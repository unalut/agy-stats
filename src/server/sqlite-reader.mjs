/**
 * @fileoverview Strictly read-only SQLite reader for local Antigravity databases.
 * Uses Node.js built-in `node:sqlite` (`DatabaseSync`) with `{ readOnly: true }`
 * and `PRAGMA query_only = ON`. Never writes to Antigravity files.
 */

import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  decodeDurationSec,
  decodeMapStringEntry,
  decodeTimestampMs,
  readString,
  readSubEnd,
  readUint32,
  readUint64Safe,
  readVarint,
  skipField,
  toUint8Array,
} from './proto-wire.mjs';

export const USER_INPUT_STEP_TYPE = 14;
export const MIN_SPEED_DURATION_SEC = 0.25;

const STATIC_MODEL_ENUMS = Object.freeze({
  235: 'MODEL_CHAT_20706',
  246: 'MODEL_GOOGLE_GEMINI_2_5_PRO',
  269: 'MODEL_CHAT_23310',
  281: 'MODEL_CLAUDE_4_SONNET',
  282: 'MODEL_CLAUDE_4_SONNET_THINKING',
  290: 'MODEL_CLAUDE_4_OPUS',
  291: 'MODEL_CLAUDE_4_OPUS_THINKING',
  312: 'MODEL_GOOGLE_GEMINI_2_5_FLASH',
  313: 'MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING',
  329: 'MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING_TOOLS',
  330: 'MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE',
  332: 'MODEL_GOOGLE_GEMINI_2_5_FLASH_IMAGE_PREVIEW',
  333: 'MODEL_CLAUDE_4_5_SONNET',
  334: 'MODEL_CLAUDE_4_5_SONNET_THINKING',
  340: 'MODEL_CLAUDE_4_5_HAIKU',
  341: 'MODEL_CLAUDE_4_5_HAIKU_THINKING',
  342: 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM',
});

const STEP_STATUSES = Object.freeze({
  1: 'PENDING',
  2: 'RUNNING',
  3: 'DONE',
  4: 'INVALID',
  5: 'CLEARED',
  6: 'CANCELED',
  7: 'ERROR',
  8: 'GENERATING',
  9: 'WAITING',
  11: 'QUEUED',
  12: 'INTERRUPTED',
});

export function decodeModelEnumInt(val) {
  const n = Math.trunc(Number(val));
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1000 && n < 100000) {
    return `MODEL_PLACEHOLDER_M${n - 1000}`;
  }
  return STATIC_MODEL_ENUMS[n] || '';
}

function withReadOnlyDb(dbPath, fn) {
  if (!dbPath || !existsSync(dbPath)) return null;
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 250;');
    } catch {
      // Ignore pragma warnings on strict read-only handles
    }
    return fn(db);
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}

/**
 * Decodes ModelUsage proto message.
 * Note: field 6 is a provider enum (e.g. 24), NOT cache write tokens.
 * Antigravity local ModelUsage does not store cacheWriteTokens (kept as 0).
 */
export function decodeModelUsageSlice(buf, state, end) {
  const usage = {
    model: '',
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    thinkingOutputTokens: 0,
    responseOutputTokens: 0,
  };
  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 1 && wt === 0) {
      const m = decodeModelEnumInt(readVarint(buf, state, end));
      if (m) usage.model = m;
    } else if (fn === 1 && wt === 2) {
      const m = readString(buf, state, end).trim();
      if (m) usage.model = m;
    } else if (fn === 2 && wt === 0) {
      usage.inputTokens = readUint64Safe(buf, state, end);
    } else if (fn === 3 && wt === 0) {
      usage.outputTokens = readUint64Safe(buf, state, end);
    } else if (fn === 5 && wt === 0) {
      usage.cacheReadTokens = readUint64Safe(buf, state, end);
    } else if (fn === 9 && wt === 0) {
      usage.thinkingOutputTokens = readUint64Safe(buf, state, end);
    } else if (fn === 10 && wt === 0) {
      usage.responseOutputTokens = readUint64Safe(buf, state, end);
    } else {
      skipField(buf, state, wt, end);
    }
  }
  state.off = end;
  return usage;
}

function decodeChatModelMetaSlice(buf, state, end) {
  let model = '';
  let usage = null;
  let ttftSec = null;
  let streamingSec = null;
  let responseModel = '';
  let modelDisplayName = '';
  const extraMeta = {};

  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 3 && wt === 0) {
      const enumStr = decodeModelEnumInt(readVarint(buf, state, end));
      if (enumStr && !model) model = enumStr;
    } else if (fn === 4 && wt === 2) {
      usage = decodeModelUsageSlice(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 11 && wt === 2) {
      ttftSec = decodeDurationSec(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 12 && wt === 2) {
      streamingSec = decodeDurationSec(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 19 && wt === 2) {
      responseModel = readString(buf, state, end).trim();
    } else if (fn === 20 && wt === 2) {
      const [k, v] = decodeMapStringEntry(buf, state, readSubEnd(buf, state, end));
      if (k && v) extraMeta[k] = v;
    } else if (fn === 21 && wt === 2) {
      modelDisplayName = readString(buf, state, end).trim();
    } else {
      skipField(buf, state, wt, end);
    }
  }
  state.off = end;

  if (extraMeta.model_enum) {
    const cleanEnum = extraMeta.model_enum.trim();
    if (cleanEnum && !/^MODEL_(?:UNSPECIFIED|UNKNOWN)$/i.test(cleanEnum) && cleanEnum !== '0') {
      model = cleanEnum;
    }
  }

  return {
    model: responseModel || model || usage?.model || '',
    enumModel: model || usage?.model || '',
    responseModel,
    modelDisplayName,
    usage,
    ttftSec,
    streamingSec,
    extraMeta,
  };
}

export function decodeGeneratorMetaBlob(rawBlob) {
  const buf = toUint8Array(rawBlob);
  if (!buf || buf.length === 0) return null;
  const state = { off: 0 };
  const end = buf.length;
  const stepIndices = [];
  let chat = null;
  let executionId = '';

  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 1 && wt === 2) {
      chat = decodeChatModelMetaSlice(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 2 && wt === 0) {
      stepIndices.push(readUint32(buf, state, end));
    } else if (fn === 2 && wt === 2) {
      const pEnd = readSubEnd(buf, state, end);
      while (state.off < pEnd) {
        stepIndices.push(readUint32(buf, state, pEnd));
      }
      state.off = pEnd;
    } else if (fn === 4 && wt === 2) {
      executionId = readString(buf, state, end).trim();
    } else {
      skipField(buf, state, wt, end);
    }
  }
  if (!chat) return null;
  const rawLastIdx = chat.extraMeta?.last_step_index;
  const lastStepIndex =
    rawLastIdx !== undefined && /^\d+$/.test(String(rawLastIdx).trim())
      ? Number(String(rawLastIdx).trim())
      : -1;
  return {
    stepIndices,
    lastStepIndex,
    executionId,
    chat,
  };
}

export function decodeStepMetaBlob(rawBlob, fallbackIdx = 0) {
  const buf = toUint8Array(rawBlob);
  if (!buf || buf.length === 0) {
    return { stepIndex: fallbackIdx, originCascadeId: '' };
  }
  const state = { off: 0 };
  const end = buf.length;
  let createdAtMs = 0;
  let startedAtMs = 0;
  let viewableAtMs = 0;
  let finishedGeneratingAtMs = 0;
  let completedAtMs = 0;
  let modelUsage = null;
  let generatorModel = '';
  let executionId = '';
  let stepIndex = fallbackIdx;
  let originCascadeId = '';

  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 1 && wt === 2) {
      createdAtMs = decodeTimestampMs(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 6 && wt === 2) {
      viewableAtMs = decodeTimestampMs(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 7 && wt === 2) {
      finishedGeneratingAtMs = decodeTimestampMs(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 8 && wt === 2) {
      completedAtMs = decodeTimestampMs(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 9 && wt === 2) {
      modelUsage = decodeModelUsageSlice(buf, state, readSubEnd(buf, state, end));
    } else if (fn === 11 && wt === 0) {
      generatorModel = decodeModelEnumInt(readVarint(buf, state, end));
    } else if (fn === 12 && wt === 2) {
      executionId = readString(buf, state, end).trim();
    } else if (fn === 20 && wt === 2) {
      const siEnd = readSubEnd(buf, state, end);
      while (state.off < siEnd) {
        const siTag = readUint32(buf, state, siEnd);
        const siFn = siTag >>> 3;
        const siWt = siTag & 7;
        if (siFn === 2 && siWt === 0) stepIndex = readUint32(buf, state, siEnd);
        else if (siFn === 4 && siWt === 2) originCascadeId = readString(buf, state, siEnd).trim().toLowerCase();
        else skipField(buf, state, siWt, siEnd);
      }
      state.off = siEnd;
    } else if (fn === 32 && wt === 2) {
      startedAtMs = decodeTimestampMs(buf, state, readSubEnd(buf, state, end));
    } else {
      skipField(buf, state, wt, end);
    }
  }

  return {
    stepIndex,
    originCascadeId,
    createdAtMs,
    startedAtMs,
    viewableAtMs,
    finishedGeneratingAtMs,
    completedAtMs,
    generatorModel,
    executionId,
    modelUsage,
  };
}

export function readConversationSummariesDb(summariesDbPath) {
  const result = withReadOnlyDb(summariesDbPath, (db) => {
    const rows = db
      .prepare(
        `SELECT conversation_id, title, step_count, last_modified_time,
                workspace_uris, status, source, project_id, agent_name,
                parent_conversation_id, nesting_depth, last_user_input_time
         FROM conversation_summaries`
      )
      .all();
    const map = new Map();
    for (const r of rows) {
      const id = String(r.conversation_id || '').trim().toLowerCase();
      if (!id) continue;
      const lastModMs = Date.parse(String(r.last_modified_time || '')) || 0;
      const lastInputMs = Date.parse(String(r.last_user_input_time || '')) || 0;
      let workspaces = [];
      const rawWs = String(r.workspace_uris || '').trim();
      if (rawWs.startsWith('[')) {
        try {
          const parsed = JSON.parse(rawWs);
          if (Array.isArray(parsed)) workspaces = parsed.map((w) => String(w)).filter(Boolean);
        } catch {
          // ignore malformed JSON
        }
      } else if (rawWs) {
        workspaces = rawWs.split(/[\s,]+/).filter(Boolean);
      }
      map.set(id, {
        conversationId: id,
        title: String(r.title || '').trim(),
        stepCount: Number(r.step_count) || 0,
        lastModifiedMs: lastModMs,
        lastUserInputMs: lastInputMs,
        workspaces,
        projectId: String(r.project_id || '').trim(),
        status: String(r.status || ''),
        source: String(r.source || ''),
        agentName: String(r.agent_name || ''),
        parentConversationId: String(r.parent_conversation_id || '').trim().toLowerCase(),
        nestingDepth: Number(r.nesting_depth) || 0,
      });
    }
    return map;
  });
  return result || new Map();
}

export function readConversationSqliteDb(dbPath, conversationId) {
  const normId = String(conversationId || '').trim().toLowerCase();
  return withReadOnlyDb(dbPath, (db) => {
    let trajectoryType = 0;
    try {
      const tm = db.prepare('SELECT trajectory_type FROM trajectory_meta LIMIT 1').get();
      trajectoryType = Number(tm?.trajectory_type || 0);
    } catch {
      // Optional table
    }

    const stepRows = db
      .prepare('SELECT idx, step_type, status, metadata FROM steps ORDER BY idx ASC')
      .all();

    const stepMap = new Map();
    const stepsByExecution = new Map();
    const stepList = [];
    const rawPromptTimestamps = [];

    for (const row of stepRows) {
      const idx = Number(row.idx);
      const stepType = Number(row.step_type) || 0;
      const meta = decodeStepMetaBlob(row.metadata, idx);
      // Skip cloned parent steps in forked / side-question conversations to avoid double counting
      if (meta.originCascadeId && normId && meta.originCascadeId !== normId) {
        continue;
      }
      const entry = {
        idx,
        stepType,
        status: STEP_STATUSES[Number(row.status)] || 'DONE',
        ...meta,
      };
      stepMap.set(idx, entry);
      stepList.push(entry);
      if (stepType === USER_INPUT_STEP_TYPE) {
        rawPromptTimestamps.push(meta.createdAtMs || meta.startedAtMs || meta.completedAtMs || 0);
      }
      if (meta.executionId) {
        if (!stepsByExecution.has(meta.executionId)) stepsByExecution.set(meta.executionId, []);
        stepsByExecution.get(meta.executionId).push(entry);
      }
    }

    const genRows = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx ASC').all();
    const calls = [];
    const coveredStepIndices = new Set();

    for (const gRow of genRows) {
      const decoded = decodeGeneratorMetaBlob(gRow.data);
      if (!decoded || !decoded.chat) continue;
      const chat = decoded.chat;
      const usage = chat.usage;

      let matchedStep = null;
      for (const sIdx of decoded.stepIndices) {
        if (stepMap.has(sIdx)) {
          matchedStep = stepMap.get(sIdx);
          coveredStepIndices.add(sIdx);
          break;
        }
      }
      if (!matchedStep && decoded.executionId && stepsByExecution.has(decoded.executionId)) {
        const list = stepsByExecution.get(decoded.executionId);
        matchedStep = list[0];
        for (const s of list) coveredStepIndices.add(s.idx);
      }
      if (!matchedStep && decoded.lastStepIndex >= 0 && stepMap.has(decoded.lastStepIndex)) {
        matchedStep = stepMap.get(decoded.lastStepIndex);
        coveredStepIndices.add(decoded.lastStepIndex);
      }

      const inputTokens = usage?.inputTokens || matchedStep?.modelUsage?.inputTokens || 0;
      const cacheReadTokens = usage?.cacheReadTokens || matchedStep?.modelUsage?.cacheReadTokens || 0;
      const outputTokens = usage?.outputTokens || matchedStep?.modelUsage?.outputTokens || 0;
      const thinkingTokens = usage?.thinkingOutputTokens || matchedStep?.modelUsage?.thinkingOutputTokens || 0;
      const responseOutputTokens =
        usage?.responseOutputTokens ||
        matchedStep?.modelUsage?.responseOutputTokens ||
        Math.max(0, outputTokens - thinkingTokens);

      if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0) {
        continue;
      }

      const startMs = matchedStep?.startedAtMs || matchedStep?.createdAtMs || 0;
      const endMs = matchedStep?.finishedGeneratingAtMs || matchedStep?.completedAtMs || 0;
      const wallSec = startMs > 0 && endMs > startMs ? (endMs - startMs) / 1000 : null;
      const ttftSec = chat.ttftSec;
      const streamingSec = chat.streamingSec;

      let totalDurationSec = null;
      if (ttftSec !== null && streamingSec !== null && ttftSec + streamingSec > 0) {
        totalDurationSec = ttftSec + streamingSec;
      } else if (streamingSec !== null && streamingSec > 0) {
        totalDurationSec = streamingSec;
      } else if (wallSec !== null && wallSec > 0 && wallSec < 600) {
        totalDurationSec = wallSec;
      }

      const effectiveStreamSec =
        streamingSec !== null && streamingSec >= MIN_SPEED_DURATION_SEC
          ? streamingSec
          : totalDurationSec !== null && totalDurationSec >= MIN_SPEED_DURATION_SEC
            ? Math.max(MIN_SPEED_DURATION_SEC, totalDurationSec - (ttftSec || 0))
            : null;

      const tps =
        totalDurationSec !== null && totalDurationSec >= MIN_SPEED_DURATION_SEC && outputTokens > 0
          ? outputTokens / totalDurationSec
          : null;
      const streamingTps =
        effectiveStreamSec !== null && outputTokens > 0 ? outputTokens / effectiveStreamSec : null;

      const rawModel =
        chat.responseModel ||
        chat.model ||
        chat.enumModel ||
        matchedStep?.modelUsage?.model ||
        matchedStep?.generatorModel ||
        'unknown';

      calls.push({
        callIndex: Number(gRow.idx),
        stepIndex: matchedStep?.idx ?? (decoded.stepIndices[0] ?? Number(gRow.idx)),
        timestampMs: startMs || endMs || 0,
        model: rawModel,
        modelDisplayName: chat.modelDisplayName || '',
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens: 0,
        outputTokens,
        thinkingTokens,
        responseOutputTokens,
        ttftSec: ttftSec !== null && ttftSec >= 0 && ttftSec < 300 ? ttftSec : null,
        streamingSec: streamingSec !== null && streamingSec >= 0 && streamingSec < 600 ? streamingSec : null,
        totalDurationSec: totalDurationSec !== null && totalDurationSec < 600 ? totalDurationSec : null,
        tps: tps !== null && tps < 2000 ? Number(tps.toFixed(2)) : null,
        streamingTps: streamingTps !== null && streamingTps < 2000 ? Number(streamingTps.toFixed(2)) : null,
        status: matchedStep?.status || 'DONE',
        source: 'sqlite',
      });
    }

    // Include any step with modelUsage that wasn't covered by gen_metadata
    for (const s of stepList) {
      if (coveredStepIndices.has(s.idx) || !s.modelUsage) continue;
      const u = s.modelUsage;
      if ((u.inputTokens || 0) === 0 && (u.outputTokens || 0) === 0 && (u.cacheReadTokens || 0) === 0) {
        continue;
      }
      const startMs = s.startedAtMs || s.createdAtMs || 0;
      const endMs = s.finishedGeneratingAtMs || s.completedAtMs || 0;
      const wallSec = startMs > 0 && endMs > startMs ? (endMs - startMs) / 1000 : null;
      const validWall = wallSec !== null && wallSec >= MIN_SPEED_DURATION_SEC && wallSec < 600 ? wallSec : null;
      const tps = validWall && u.outputTokens > 0 ? Number((u.outputTokens / validWall).toFixed(2)) : null;

      calls.push({
        callIndex: calls.length,
        stepIndex: s.idx,
        timestampMs: startMs || endMs || 0,
        model: u.model || s.generatorModel || 'unknown',
        modelDisplayName: '',
        inputTokens: u.inputTokens || 0,
        cacheReadTokens: u.cacheReadTokens || 0,
        cacheWriteTokens: 0,
        outputTokens: u.outputTokens || 0,
        thinkingTokens: u.thinkingOutputTokens || 0,
        responseOutputTokens: u.responseOutputTokens || Math.max(0, (u.outputTokens || 0) - (u.thinkingOutputTokens || 0)),
        ttftSec: null,
        streamingSec: validWall,
        totalDurationSec: validWall,
        tps,
        streamingTps: tps,
        status: s.status || 'DONE',
        source: 'sqlite-step',
      });
    }

    const firstStepMs = stepList.find((s) => s.createdAtMs > 0)?.createdAtMs || 0;
    const lastStepMs = [...stepList].reverse().find((s) => s.createdAtMs > 0)?.createdAtMs || firstStepMs;

    for (const c of calls) {
      if (!c.timestampMs) {
        c.timestampMs = lastStepMs || firstStepMs || 0;
      }
    }

    const promptTimestamps = rawPromptTimestamps.map((ts) => ts || lastStepMs || firstStepMs || 0);
    calls.sort((a, b) => a.timestampMs - b.timestampMs || a.stepIndex - b.stepIndex);

    return {
      conversationId: normId,
      trajectoryType,
      stepCount: stepList.length,
      promptTimestamps,
      firstTimestampMs: firstStepMs,
      lastTimestampMs: lastStepMs,
      calls,
      source: 'sqlite',
    };
  });
}
