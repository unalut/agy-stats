/**
 * @fileoverview Permanent local statistical archive (`history-archive.json`).
 * Stores ONLY privacy-minimal statistical telemetry (workspace paths, timestamps,
 * model/token/timing records — zero chat text, prompts, titles, or code) inside
 * AGY Stats' own plugin data directory so deleted sessions and projects remain
 * included in usage statistics.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { ensureDir } from './paths.mjs';

export const ARCHIVE_SCHEMA_VERSION = 1;

export function loadHistoryArchive(archivePath) {
  if (!archivePath || !existsSync(archivePath)) {
    return { schemaVersion: ARCHIVE_SCHEMA_VERSION, entries: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(archivePath, 'utf8'));
    if (
      parsed &&
      parsed.schemaVersion === ARCHIVE_SCHEMA_VERSION &&
      parsed.entries &&
      typeof parsed.entries === 'object'
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupted archive and start fresh cleanly
  }
  return { schemaVersion: ARCHIVE_SCHEMA_VERSION, entries: {} };
}

export function saveHistoryArchive(archivePath, dataDir, archiveObj) {
  if (!archivePath) return;
  try {
    ensureDir(dataDir);
    const tmpPath = `${archivePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(archiveObj), 'utf8');
    renameSync(tmpPath, archivePath);
  } catch {
    // Non-fatal if plugin data directory is temporarily unwritable
  }
}

export function compactCallForArchive(call) {
  return {
    callIndex: Number(call.callIndex) || 0,
    stepIndex: Number(call.stepIndex) || 0,
    timestampMs: Number(call.timestampMs) || 0,
    model: String(call.model || 'unknown'),
    modelDisplayName: String(call.modelDisplayName || ''),
    inputTokens: Number(call.inputTokens) || 0,
    cacheReadTokens: Number(call.cacheReadTokens) || 0,
    cacheWriteTokens: Number(call.cacheWriteTokens) || 0,
    outputTokens: Number(call.outputTokens) || 0,
    thinkingTokens: Number(call.thinkingTokens) || 0,
    responseOutputTokens: Number(call.responseOutputTokens) || 0,
    ttftSec: call.ttftSec ?? null,
    streamingSec: call.streamingSec ?? null,
    totalDurationSec: call.totalDurationSec ?? null,
    tps: call.tps ?? null,
    streamingTps: call.streamingTps ?? null,
    status: String(call.status || 'DONE'),
    source: String(call.source || 'sqlite'),
  };
}

export function buildArchiveEntry(conv, sig, nowMs = Date.now()) {
  return {
    sig: String(sig || ''),
    workspaces: Array.isArray(conv.workspaces) ? [...conv.workspaces] : [],
    parentConversationId: String(conv.parentConversationId || ''),
    nestingDepth: Number(conv.nestingDepth) || 0,
    stepCount: Number(conv.stepCount) || 0,
    promptTimestamps: Array.isArray(conv.promptTimestamps) ? [...conv.promptTimestamps] : [],
    firstTimestampMs: Number(conv.firstTimestampMs) || 0,
    lastTimestampMs: Number(conv.lastTimestampMs) || 0,
    calls: Array.isArray(conv.calls) ? conv.calls.map(compactCallForArchive) : [],
    source: String(conv.source || 'sqlite'),
    archivedAtMs: Number(nowMs) || Date.now(),
  };
}

function sameStringArray(a, b) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    if (arrA[i] !== arrB[i]) return false;
  }
  return true;
}

export function isArchiveEntryUpToDate(existing, conv, sig) {
  if (!existing || typeof existing !== 'object') return false;
  if (existing.sig !== String(sig || '')) return false;
  if (existing.parentConversationId !== String(conv.parentConversationId || '')) return false;
  if ((Number(existing.stepCount) || 0) !== (Number(conv.stepCount) || 0)) return false;
  if ((existing.calls?.length || 0) !== (conv.calls?.length || 0)) return false;
  if ((existing.promptTimestamps?.length || 0) !== (conv.promptTimestamps?.length || 0)) return false;
  if (!sameStringArray(existing.workspaces, conv.workspaces)) return false;
  return true;
}

/**
 * Deterministic deduplicating union of incoming archive entries into `targetEntries`.
 * Keeps the richer/newer entry on collision and sanitizes incoming records so no
 * conversation text/titles ever enter the archive.
 */
export function mergeArchiveEntries(targetEntries, incomingEntries, nowMs = Date.now()) {
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const [rawId, incoming] of Object.entries(incomingEntries || {})) {
    const id = String(rawId || '').trim().toLowerCase();
    if (!id || !incoming || typeof incoming !== 'object') {
      skipped++;
      continue;
    }
    const sanitized = buildArchiveEntry(incoming, incoming.sig || 'imported', incoming.archivedAtMs || nowMs);
    if (sanitized.calls.length === 0 && sanitized.promptTimestamps.length === 0) {
      skipped++;
      continue;
    }

    const existing = targetEntries[id];
    if (!existing) {
      targetEntries[id] = sanitized;
      added++;
      continue;
    }

    const curCalls = existing.calls?.length || 0;
    const incCalls = sanitized.calls.length;
    const curLast = Number(existing.lastTimestampMs) || 0;
    const incLast = Number(sanitized.lastTimestampMs) || 0;
    const curWsLen = existing.workspaces?.length || 0;
    const incWsLen = sanitized.workspaces.length;

    const isRicher =
      incCalls > curCalls ||
      (incCalls === curCalls && incLast > curLast) ||
      (incCalls === curCalls && curWsLen === 0 && incWsLen > 0);

    if (isRicher) {
      if (sanitized.workspaces.length === 0 && curWsLen > 0) {
        sanitized.workspaces = [...existing.workspaces];
      }
      if (!sanitized.parentConversationId && existing.parentConversationId) {
        sanitized.parentConversationId = existing.parentConversationId;
      }
      targetEntries[id] = sanitized;
      updated++;
    } else {
      skipped++;
    }
  }

  return { added, updated, skipped };
}
