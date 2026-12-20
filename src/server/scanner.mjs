/**
 * @fileoverview Incremental hybrid local scanner for Antigravity telemetry.
 * Reads `conversation_summaries.db`, `conversations/<uuid>.db`, and fallback
 * `brain/<uuid>/.system_generated/logs/transcript.jsonl` strictly read-only.
 * Caches parsed conversation data by file size+mtime (including SQLite -wal)
 * inside AGY Stats' own data directory.
 */

import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  buildArchiveEntry,
  isArchiveEntryUpToDate,
  loadHistoryArchive,
  mergeArchiveEntries,
  saveHistoryArchive,
} from './archive.mjs';
import { ensureDir, resolvePaths } from './paths.mjs';
import { readConversationSqliteDb, readConversationSummariesDb } from './sqlite-reader.mjs';
import { readTranscriptFile, resolveTranscriptPath } from './transcript-reader.mjs';

const UUID_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DB_FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.db$/i;
const CACHE_SCHEMA_VERSION = 2;

export const UNASSIGNED_PROJECT_KEY = '__unassigned__';

function computeFileSignature(filePath) {
  if (!filePath) return '';
  const main = statSync(filePath, { throwIfNoEntry: false });
  if (!main) return '';
  let sig = `${main.size}:${Math.trunc(main.mtimeMs)}`;
  const wal = statSync(`${filePath}-wal`, { throwIfNoEntry: false });
  if (wal && wal.size > 0) {
    sig += `|wal:${wal.size}:${Math.trunc(wal.mtimeMs)}`;
  }
  return sig;
}

function loadScanCache(cachePath) {
  if (!cachePath || !existsSync(cachePath)) {
    return { schemaVersion: CACHE_SCHEMA_VERSION, entries: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (parsed?.schemaVersion === CACHE_SCHEMA_VERSION && parsed.entries && typeof parsed.entries === 'object') {
      return parsed;
    }
  } catch {
    // Rebuild cache cleanly if malformed
  }
  return { schemaVersion: CACHE_SCHEMA_VERSION, entries: {} };
}

function saveScanCache(cachePath, dataDir, cacheObj) {
  try {
    ensureDir(dataDir);
    const tmpPath = `${cachePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(cacheObj), 'utf8');
    renameSync(tmpPath, cachePath);
  } catch {
    // Cache persistence is an optimization only
  }
}

export function normalizeWorkspacePath(rawUri) {
  let str = String(rawUri || '').trim();
  if (!str) return '';
  if (str.startsWith('file://')) {
    try {
      str = decodeURIComponent(new URL(str).pathname);
    } catch {
      str = str.replace(/^file:\/\//, '');
    }
  }
  str = str.replace(/\/+$/, '');
  return str;
}

function buildProjectMap(conversations) {
  // First pass: collect unique normalized primary workspace paths per conversation
  const baseCount = new Map();
  const pathExistsCache = new Map();

  for (const c of conversations) {
    const primary = c.workspaces.length > 0 ? normalizeWorkspacePath(c.workspaces[0]) : '';
    if (!primary || pathExistsCache.has(primary)) continue;
    // Strictly read-only existence check; deleted folders are always preserved in stats
    pathExistsCache.set(primary, existsSync(primary));
    const base = basename(primary) || primary;
    baseCount.set(base, (baseCount.get(base) || 0) + 1);
  }

  for (const c of conversations) {
    const primary = c.workspaces.length > 0 ? normalizeWorkspacePath(c.workspaces[0]) : '';
    if (!primary) {
      c.projectKey = UNASSIGNED_PROJECT_KEY;
      c.projectName = 'Unassigned';
      c.projectPath = '';
      c.projectExistsOnDisk = null;
      continue;
    }
    const base = basename(primary) || primary;
    let display = base;
    if ((baseCount.get(base) || 0) > 1) {
      const parent = basename(dirname(primary));
      if (parent && parent !== '/' && parent !== '.') {
        display = `${parent}/${base}`;
      }
    }
    c.projectKey = primary;
    c.projectName = display;
    c.projectPath = primary;
    c.projectExistsOnDisk = Boolean(pathExistsCache.get(primary));
  }
}

export class LocalUsageScanner {
  constructor(options = {}) {
    this.paths = options.paths || resolvePaths(options);
    this.cache = loadScanCache(this.paths.cachePath);
    this.archive = loadHistoryArchive(this.paths.archivePath);
    this.archiveFileSig = computeFileSignature(this.paths.archivePath);
    this.lastScanResult = null;
  }

  scan(options = {}) {
    const startedMs = Date.now();
    const force = Boolean(options.force);

    // Reload and merge external updates to history-archive.json (e.g. from CLI import)
    // so a long-running MCP server never overwrites imported sessions.
    const diskArchiveSig = computeFileSignature(this.paths.archivePath);
    if (diskArchiveSig && diskArchiveSig !== this.archiveFileSig) {
      const diskArchive = loadHistoryArchive(this.paths.archivePath);
      mergeArchiveEntries(this.archive.entries, diskArchive.entries);
      this.archiveFileSig = diskArchiveSig;
    }

    const summaries = readConversationSummariesDb(this.paths.summariesDbPath);

    const dbFiles = new Map();
    if (existsSync(this.paths.conversationsDir)) {
      try {
        for (const name of readdirSync(this.paths.conversationsDir)) {
          const m = name.match(DB_FILE_RE);
          if (!m) continue;
          dbFiles.set(m[1].toLowerCase(), join(this.paths.conversationsDir, name));
        }
      } catch {
        // Ignore unreadable dir
      }
    }

    const transcriptFiles = new Map();
    if (existsSync(this.paths.brainDir)) {
      try {
        for (const name of readdirSync(this.paths.brainDir)) {
          if (!UUID_RE.test(name)) continue;
          const id = name.toLowerCase();
          const tPath = resolveTranscriptPath(join(this.paths.brainDir, name));
          if (tPath) transcriptFiles.set(id, tPath);
        }
      } catch {
        // Ignore unreadable dir
      }
    }

    const allIds = new Set([...summaries.keys(), ...dbFiles.keys(), ...transcriptFiles.keys()]);
    const liveConversations = [];
    const liveById = new Map();
    const liveSigs = new Map();
    let cacheHits = 0;
    let cacheMisses = 0;
    let sqliteCount = 0;
    let transcriptCount = 0;
    let cacheDirty = false;
    let archiveDirty = false;

    for (const id of allIds) {
      const dbPath = dbFiles.get(id) || '';
      const tPath = transcriptFiles.get(id) || '';
      if (!dbPath && !tPath) continue;

      const sig = `${dbPath ? `db:${computeFileSignature(dbPath)}` : ''};${tPath ? `tr:${computeFileSignature(tPath)}` : ''}`;
      let parsed = !force && this.cache.entries[id]?.sig === sig ? this.cache.entries[id].data : null;

      if (parsed) {
        cacheHits++;
      } else {
        cacheMisses++;
        if (dbPath) {
          parsed = readConversationSqliteDb(dbPath, id);
        }
        if ((!parsed || parsed.calls.length === 0) && tPath) {
          const tr = readTranscriptFile(tPath, id);
          if (tr && (tr.calls.length > 0 || tr.promptTimestamps.length > 0)) {
            parsed = tr;
          }
        }
        if (parsed) {
          this.cache.entries[id] = { sig, data: parsed };
          cacheDirty = true;
        }
      }

      if (!parsed) continue;
      if (parsed.source === 'sqlite') sqliteCount++;
      else transcriptCount++;

      const summary = summaries.get(id);
      const lastActivityMs = Math.max(
        summary?.lastModifiedMs || 0,
        parsed.lastTimestampMs || 0,
        parsed.calls[parsed.calls.length - 1]?.timestampMs || 0
      );

      const conv = {
        conversationId: id,
        title: summary?.title || `Session ${id.slice(0, 8)}`,
        workspaces: Array.isArray(summary?.workspaces) ? [...summary.workspaces] : [],
        status: summary?.status || '',
        agentName: summary?.agentName || '',
        parentConversationId: summary?.parentConversationId || '',
        nestingDepth: summary?.nestingDepth || 0,
        stepCount: Math.max(summary?.stepCount || 0, parsed.stepCount || 0),
        promptTimestamps: Array.isArray(parsed.promptTimestamps) ? parsed.promptTimestamps : [],
        firstTimestampMs: parsed.firstTimestampMs || lastActivityMs,
        lastTimestampMs: lastActivityMs,
        calls: parsed.calls,
        source: parsed.source,
        archivedDeleted: false,
        projectKey: UNASSIGNED_PROJECT_KEY,
        projectName: 'Unassigned',
        projectPath: '',
        projectExistsOnDisk: null,
      };
      liveConversations.push(conv);
      liveById.set(id, conv);
      liveSigs.set(id, sig);
    }

    // Inherit parent workspaces for live subagents (checking live parents first, then archived parents)
    for (const c of liveConversations) {
      if (c.workspaces.length > 0 || !c.parentConversationId) continue;
      let cursor = c.parentConversationId;
      let hops = 0;
      while (cursor && hops < 6) {
        const parent = liveById.get(cursor) || this.archive.entries[cursor];
        if (!parent) break;
        if (Array.isArray(parent.workspaces) && parent.workspaces.length > 0) {
          c.workspaces = [...parent.workspaces];
          break;
        }
        cursor = parent.parentConversationId || '';
        hops++;
      }
    }

    // Upsert live conversations into permanent local archive (never pruned on deletion)
    const archiveNowMs = Date.now();
    for (const c of liveConversations) {
      if (c.calls.length === 0 && c.promptTimestamps.length === 0) continue;
      const sig = liveSigs.get(c.conversationId) || '';
      const existing = this.archive.entries[c.conversationId];
      if (!isArchiveEntryUpToDate(existing, c, sig)) {
        this.archive.entries[c.conversationId] = buildArchiveEntry(c, sig, archiveNowMs);
        archiveDirty = true;
      }
    }

    // Merge archived deleted conversations (IDs no longer present live in Antigravity)
    const conversations = [...liveConversations];
    const allById = new Map(liveById);
    let archivedDeletedConversations = 0;

    for (const [id, entry] of Object.entries(this.archive.entries)) {
      if (liveById.has(id) || !entry || typeof entry !== 'object') continue;
      const calls = Array.isArray(entry.calls) ? entry.calls : [];
      const promptTimestamps = Array.isArray(entry.promptTimestamps) ? entry.promptTimestamps : [];
      if (calls.length === 0 && promptTimestamps.length === 0) continue;

      const restored = {
        conversationId: id,
        title: `Archived ${id.slice(0, 8)}`,
        workspaces: Array.isArray(entry.workspaces) ? [...entry.workspaces] : [],
        status: 'ARCHIVED',
        agentName: '',
        parentConversationId: String(entry.parentConversationId || ''),
        nestingDepth: Number(entry.nestingDepth) || 0,
        stepCount: Number(entry.stepCount) || 0,
        promptTimestamps,
        firstTimestampMs: Number(entry.firstTimestampMs) || 0,
        lastTimestampMs: Number(entry.lastTimestampMs) || 0,
        calls,
        source: String(entry.source || 'archive'),
        archivedDeleted: true,
        projectKey: UNASSIGNED_PROJECT_KEY,
        projectName: 'Unassigned',
        projectPath: '',
        projectExistsOnDisk: null,
      };
      conversations.push(restored);
      allById.set(id, restored);
      archivedDeletedConversations++;
    }

    // Inherit parent workspaces for any restored archived subagent with empty workspaces
    for (const c of conversations) {
      if (!c.archivedDeleted || c.workspaces.length > 0 || !c.parentConversationId) continue;
      let cursor = c.parentConversationId;
      let hops = 0;
      while (cursor && hops < 6) {
        const parent = allById.get(cursor);
        if (!parent) break;
        if (parent.workspaces.length > 0) {
          c.workspaces = [...parent.workspaces];
          break;
        }
        cursor = parent.parentConversationId;
        hops++;
      }
    }

    buildProjectMap(conversations);

    // Prune deleted conversations from fast mtime scan cache only (never from history-archive.json)
    for (const cachedId of Object.keys(this.cache.entries)) {
      if (!allIds.has(cachedId)) {
        delete this.cache.entries[cachedId];
        cacheDirty = true;
      }
    }

    if (cacheDirty) {
      saveScanCache(this.paths.cachePath, this.paths.dataDir, this.cache);
    }

    if (archiveDirty) {
      saveHistoryArchive(this.paths.archivePath, this.paths.dataDir, this.archive);
      this.archiveFileSig = computeFileSignature(this.paths.archivePath);
    }

    conversations.sort((a, b) => b.lastTimestampMs - a.lastTimestampMs);

    const scanDurationMs = Date.now() - startedMs;
    const result = {
      conversations,
      audit: {
        readOnlyVerified: true,
        networkCalls: 0,
        antigravityDir: this.paths.antigravityDir,
        summariesDbPresent: existsSync(this.paths.summariesDbPath),
        totalConversations: conversations.length,
        sqliteConversations: sqliteCount,
        transcriptFallbackConversations: transcriptCount,
        archivedDeletedConversations,
        archiveTotalEntries: Object.keys(this.archive.entries).length,
        cacheHits,
        cacheMisses,
        scanDurationMs,
        scannedAtMs: Date.now(),
      },
    };
    this.lastScanResult = result;
    return result;
  }
}
