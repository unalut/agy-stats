/**
 * @fileoverview Strictly read-only Export & Import CLI for merging Antigravity
 * usage history from another machine (e.g., laptop -> desktop) into AGY Stats'
 * permanent local `history-archive.json`.
 *
 * Usage:
 *   node --no-warnings src/server/import-history.mjs export <output.json> [--antigravity-dir=<dir>]
 *   node --no-warnings src/server/import-history.mjs import <archive.json|antigravity-dir> [--data-dir=<dir>] [--dry-run]
 */

import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARCHIVE_SCHEMA_VERSION,
  buildArchiveEntry,
  loadHistoryArchive,
  mergeArchiveEntries,
  saveHistoryArchive,
} from './archive.mjs';
import { ensureDir, resolvePaths } from './paths.mjs';
import { readConversationSqliteDb, readConversationSummariesDb } from './sqlite-reader.mjs';
import { readTranscriptFile, resolveTranscriptPath } from './transcript-reader.mjs';

const UUID_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DB_FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.db$/i;

function scanDirectoryReadOnlyToEntries(sourceDir) {
  const absDir = resolve(sourceDir);
  const summariesPath = join(absDir, 'conversation_summaries.db');
  const summaries = existsSync(summariesPath) ? readConversationSummariesDb(summariesPath) : new Map();

  // Support either a full ~/.gemini/antigravity copy OR a directory containing <uuid>.db files directly
  const nestedConvDir = join(absDir, 'conversations');
  const convDir = existsSync(nestedConvDir) ? nestedConvDir : absDir;

  const dbFiles = new Map();
  if (existsSync(convDir)) {
    for (const name of readdirSync(convDir)) {
      const m = name.match(DB_FILE_RE);
      if (!m) continue;
      dbFiles.set(m[1].toLowerCase(), join(convDir, name));
    }
  }

  const brainDir = join(absDir, 'brain');
  const transcriptFiles = new Map();
  if (existsSync(brainDir)) {
    for (const name of readdirSync(brainDir)) {
      if (!UUID_RE.test(name)) continue;
      const tPath = resolveTranscriptPath(join(brainDir, name));
      if (tPath) transcriptFiles.set(name.toLowerCase(), tPath);
    }
  }

  const allIds = new Set([...summaries.keys(), ...dbFiles.keys(), ...transcriptFiles.keys()]);
  const convMap = new Map();

  for (const id of allIds) {
    const dbPath = dbFiles.get(id) || '';
    const tPath = transcriptFiles.get(id) || '';
    if (!dbPath && !tPath) continue;

    let parsed = dbPath ? readConversationSqliteDb(dbPath, id) : null;
    if ((!parsed || parsed.calls.length === 0) && tPath) {
      const tr = readTranscriptFile(tPath, id);
      if (tr && (tr.calls.length > 0 || tr.promptTimestamps.length > 0)) {
        parsed = tr;
      }
    }
    if (!parsed || (parsed.calls.length === 0 && parsed.promptTimestamps.length === 0)) continue;

    const summary = summaries.get(id);
    const lastActivityMs = Math.max(
      summary?.lastModifiedMs || 0,
      parsed.lastTimestampMs || 0,
      parsed.calls[parsed.calls.length - 1]?.timestampMs || 0
    );

    convMap.set(id, {
      conversationId: id,
      workspaces: Array.isArray(summary?.workspaces) ? [...summary.workspaces] : [],
      parentConversationId: summary?.parentConversationId || '',
      nestingDepth: summary?.nestingDepth || 0,
      stepCount: Math.max(summary?.stepCount || 0, parsed.stepCount || 0),
      promptTimestamps: Array.isArray(parsed.promptTimestamps) ? parsed.promptTimestamps : [],
      firstTimestampMs: parsed.firstTimestampMs || lastActivityMs,
      lastTimestampMs: lastActivityMs,
      calls: parsed.calls,
      source: parsed.source,
    });
  }

  // Inherit parent workspaces for subagents before building archive entries
  for (const c of convMap.values()) {
    if (c.workspaces.length > 0 || !c.parentConversationId) continue;
    let cursor = c.parentConversationId;
    let hops = 0;
    while (cursor && hops < 6) {
      const parent = convMap.get(cursor);
      if (!parent) break;
      if (parent.workspaces.length > 0) {
        c.workspaces = [...parent.workspaces];
        break;
      }
      cursor = parent.parentConversationId;
      hops++;
    }
  }

  const nowMs = Date.now();
  const entries = {};
  for (const [id, conv] of convMap.entries()) {
    entries[id] = buildArchiveEntry(conv, `imported:${id}`, nowMs);
  }
  return entries;
}

function summarizeEntries(entries) {
  let conversations = 0;
  let steps = 0;
  let tokens = 0;
  for (const entry of Object.values(entries || {})) {
    if (!entry || typeof entry !== 'object') continue;
    conversations++;
    const calls = Array.isArray(entry.calls) ? entry.calls : [];
    steps += calls.length;
    for (const c of calls) {
      tokens +=
        (Number(c.inputTokens) || 0) +
        (Number(c.outputTokens) || 0) +
        (Number(c.cacheReadTokens) || 0) +
        (Number(c.cacheWriteTokens) || 0);
    }
  }
  return { conversations, steps, tokens };
}

function formatBackupStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function exportArchiveFromDir({ antigravityDir = '', outputPath } = {}) {
  if (!outputPath) {
    throw new Error('outputPath is required for export');
  }
  const paths = resolvePaths({
    env: antigravityDir ? { ...process.env, AGY_STATS_ANTIGRAVITY_DIR: antigravityDir } : process.env,
  });
  const sourceDir = antigravityDir ? resolve(antigravityDir) : paths.antigravityDir;
  if (!existsSync(sourceDir)) {
    throw new Error(`Antigravity directory not found: ${sourceDir}`);
  }

  const entries = scanDirectoryReadOnlyToEntries(sourceDir);
  const absOut = resolve(outputPath);
  const payload = {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    exportedAtMs: Date.now(),
    entries,
  };
  saveHistoryArchive(absOut, dirname(absOut), payload);

  const stats = summarizeEntries(entries);
  const sizeBytes = existsSync(absOut) ? statSync(absOut).size : 0;
  return {
    sourceDir,
    outputPath: absOut,
    sizeBytes,
    ...stats,
  };
}

export function importHistoryFromSource({ sourcePath, dataDir = '', dryRun = false } = {}) {
  if (!sourcePath) {
    throw new Error('sourcePath is required for import');
  }
  const absSource = resolve(sourcePath);
  if (!existsSync(absSource)) {
    throw new Error(`Import source not found: ${absSource}`);
  }

  const st = statSync(absSource);
  let sourceType = 'directory';
  let incomingEntries = {};

  if (st.isDirectory()) {
    sourceType = 'directory';
    incomingEntries = scanDirectoryReadOnlyToEntries(absSource);
  } else {
    sourceType = 'archive-json';
    const raw = JSON.parse(readFileSync(absSource, 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.entries || typeof raw.entries !== 'object') {
      throw new Error(`Unsupported archive JSON format in ${absSource} (expected { entries: { ... } })`);
    }
    incomingEntries = raw.entries;
  }

  const paths = resolvePaths({ dataDirOverride: dataDir });
  const targetArchive = loadHistoryArchive(paths.archivePath);
  const before = summarizeEntries(targetArchive.entries);
  const incomingSummary = summarizeEntries(incomingEntries);

  const merged = mergeArchiveEntries(targetArchive.entries, incomingEntries, Date.now());
  const after = summarizeEntries(targetArchive.entries);

  let backupPath = '';
  if (!dryRun && (merged.added > 0 || merged.updated > 0)) {
    ensureDir(paths.dataDir);
    if (existsSync(paths.archivePath)) {
      backupPath = join(paths.dataDir, `history-archive.backup-${formatBackupStamp()}.json`);
      copyFileSync(paths.archivePath, backupPath);
    }
    saveHistoryArchive(paths.archivePath, paths.dataDir, targetArchive);
  }

  return {
    sourcePath: absSource,
    sourceType,
    archivePath: paths.archivePath,
    backupPath,
    dryRun: Boolean(dryRun),
    incoming: incomingSummary,
    before,
    after,
    ...merged,
  };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const positional = [];
  const flags = { dryRun: false, dataDir: '', antigravityDir: '' };

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a.startsWith('--data-dir=')) flags.dataDir = a.slice('--data-dir='.length);
    else if (a === '--data-dir' && i + 1 < rest.length) flags.dataDir = rest[++i];
    else if (a.startsWith('--antigravity-dir=')) flags.antigravityDir = a.slice('--antigravity-dir='.length);
    else if (a === '--antigravity-dir' && i + 1 < rest.length) flags.antigravityDir = rest[++i];
    else positional.push(a);
  }

  return { command, positional, flags };
}

function formatTokens(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const { command, positional, flags } = parseCliArgs(process.argv.slice(2));
  try {
    if (command === 'export') {
      const outPath = positional[0];
      if (!outPath) {
        console.error('Usage: npm run export-history -- <output.json> [--antigravity-dir=<dir>]');
        process.exit(1);
      }
      const res = exportArchiveFromDir({ antigravityDir: flags.antigravityDir, outputPath: outPath });
      console.log(
        `Exported ${res.conversations} sessions (${res.steps} steps, ${formatTokens(res.tokens)} tokens) -> ${res.outputPath} (${(res.sizeBytes / 1024).toFixed(1)} KB)`
      );
    } else if (command === 'import') {
      const srcPath = positional[0];
      if (!srcPath) {
        console.error('Usage: npm run import-history -- <archive.json|antigravity-dir> [--dry-run] [--data-dir=<dir>]');
        process.exit(1);
      }
      const res = importHistoryFromSource({
        sourcePath: srcPath,
        dataDir: flags.dataDir,
        dryRun: flags.dryRun,
      });
      const prefix = res.dryRun ? '[DRY RUN] ' : '';
      console.log(`${prefix}Source (${res.sourceType}): ${res.incoming.conversations} sessions (${res.incoming.steps} steps, ${formatTokens(res.incoming.tokens)} tokens)`);
      console.log(`${prefix}Merge result: +${res.added} added, ${res.updated} updated, ${res.skipped} skipped`);
      console.log(`${prefix}Archive total: ${res.before.conversations} -> ${res.after.conversations} sessions (${formatTokens(res.before.tokens)} -> ${formatTokens(res.after.tokens)} tokens)`);
      if (res.backupPath) console.log(`Backup saved: ${res.backupPath}`);
      if (!res.dryRun) console.log(`Archive written: ${res.archivePath}`);
    } else {
      console.error('Usage:\n  npm run export-history -- <output.json>\n  npm run import-history -- <archive.json|antigravity-dir> [--dry-run]');
      process.exit(1);
    }
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
