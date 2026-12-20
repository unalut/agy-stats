/**
 * @fileoverview Strictly read-only JSONL fallback reader for Antigravity
 * `brain/<uuid>/.system_generated/logs/transcript.jsonl` files.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MIN_SPEED_DURATION_SEC } from './sqlite-reader.mjs';

const MAX_COMPACT_BYTES = 24 * 1024 * 1024;
const MAX_FULL_BYTES = 12 * 1024 * 1024;

export function resolveTranscriptPath(brainConversationDir) {
  const logsDir = join(brainConversationDir, '.system_generated', 'logs');
  const compact = join(logsDir, 'transcript.jsonl');
  if (existsSync(compact)) {
    const st = statSync(compact, { throwIfNoEntry: false });
    if (st && st.isFile() && st.size <= MAX_COMPACT_BYTES) return compact;
  }
  const full = join(logsDir, 'transcript_full.jsonl');
  if (existsSync(full)) {
    const st = statSync(full, { throwIfNoEntry: false });
    if (st && st.isFile() && st.size <= MAX_FULL_BYTES) return full;
  }
  return '';
}

export function readTranscriptFile(filePath, conversationId) {
  if (!filePath || !existsSync(filePath)) return null;
  let raw = '';
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const records = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed));
    } catch {
      // Skip partial trailing line while file is actively written
    }
  }
  if (records.length === 0) return null;

  const calls = [];
  const promptTimestamps = [];
  let firstTimestampMs = 0;
  let lastTimestampMs = 0;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const tsMs = Date.parse(String(rec.created_at || '')) || 0;
    if (tsMs > 0) {
      if (!firstTimestampMs || tsMs < firstTimestampMs) firstTimestampMs = tsMs;
      if (tsMs > lastTimestampMs) lastTimestampMs = tsMs;
    }

    if (rec.type === 'USER_INPUT') {
      promptTimestamps.push(tsMs || lastTimestampMs || firstTimestampMs || 0);
    }

    const inputTokens = Math.max(0, Math.floor(Number(rec.input_tokens) || 0));
    const cacheReadTokens = Math.max(0, Math.floor(Number(rec.cache_read_tokens) || 0));
    const outputTokens = Math.max(0, Math.floor(Number(rec.output_tokens) || 0));

    if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0) {
      continue;
    }

    let approxDurationSec = null;
    if (tsMs > 0 && i + 1 < records.length) {
      const nextMs = Date.parse(String(records[i + 1]?.created_at || '')) || 0;
      const diffSec = nextMs > tsMs ? (nextMs - tsMs) / 1000 : null;
      if (diffSec !== null && diffSec >= MIN_SPEED_DURATION_SEC && diffSec < 180) {
        approxDurationSec = Number(diffSec.toFixed(2));
      }
    }

    const tps =
      approxDurationSec !== null && outputTokens > 0
        ? Number((outputTokens / approxDurationSec).toFixed(2))
        : null;

    calls.push({
      callIndex: calls.length,
      stepIndex: Number.isInteger(rec.step_index) ? rec.step_index : i,
      timestampMs: tsMs || lastTimestampMs || 0,
      model: String(rec.model || 'unknown').trim() || 'unknown',
      modelDisplayName: '',
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens: 0,
      outputTokens,
      thinkingTokens: 0,
      responseOutputTokens: outputTokens,
      ttftSec: null,
      streamingSec: approxDurationSec,
      totalDurationSec: approxDurationSec,
      tps: tps !== null && tps < 2000 ? tps : null,
      streamingTps: tps !== null && tps < 2000 ? tps : null,
      status: String(rec.status || 'DONE'),
      source: 'transcript',
    });
  }

  return {
    conversationId: String(conversationId || '').trim().toLowerCase(),
    trajectoryType: 0,
    stepCount: records.length,
    promptTimestamps,
    firstTimestampMs,
    lastTimestampMs,
    calls,
    source: 'transcript',
  };
}
