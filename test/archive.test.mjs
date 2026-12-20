import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { buildStatistics } from '../src/server/aggregator.mjs';
import { mergeArchiveEntries } from '../src/server/archive.mjs';
import { exportArchiveFromDir, importHistoryFromSource } from '../src/server/import-history.mjs';
import { resolvePaths } from '../src/server/paths.mjs';
import { LocalUsageScanner } from '../src/server/scanner.mjs';
import { USER_INPUT_STEP_TYPE } from '../src/server/sqlite-reader.mjs';

function encodeVarint(val) {
  let n = BigInt(val);
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function fieldVarint(fn, val) {
  return Buffer.concat([encodeVarint((fn << 3) | 0), encodeVarint(val)]);
}

function fieldBytes(fn, buf) {
  return Buffer.concat([encodeVarint((fn << 3) | 2), encodeVarint(buf.length), buf]);
}

function fieldString(fn, str) {
  return fieldBytes(fn, Buffer.from(str, 'utf8'));
}

function encodeTimestamp(sec, nanos = 0) {
  return Buffer.concat([fieldVarint(1, sec), fieldVarint(2, nanos)]);
}

function createConversationDb(dbPath, { sec, model, displayName, input, cacheRead, output, thinking }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE trajectory_meta (trajectory_type INTEGER);
    CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB);
    CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
  `);
  db.prepare('INSERT INTO trajectory_meta (trajectory_type) VALUES (?)').run(1);

  const promptMeta = Buffer.concat([fieldBytes(1, encodeTimestamp(sec))]);
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)').run(
    0,
    USER_INPUT_STEP_TYPE,
    3,
    promptMeta
  );

  const genStepMeta = Buffer.concat([
    fieldBytes(1, encodeTimestamp(sec + 2)),
    fieldBytes(32, encodeTimestamp(sec + 2)),
    fieldBytes(7, encodeTimestamp(sec + 5)),
  ]);
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)').run(1, 15, 3, genStepMeta);

  const usageBlob = Buffer.concat([
    fieldVarint(2, input),
    fieldVarint(3, output),
    fieldVarint(5, cacheRead),
    fieldVarint(9, thinking),
    fieldVarint(10, Math.max(0, output - thinking)),
  ]);
  const chatBlob = Buffer.concat([
    fieldBytes(4, usageBlob),
    fieldString(19, model),
    fieldString(21, displayName),
  ]);
  const genBlob = Buffer.concat([fieldBytes(1, chatBlob), fieldVarint(2, 1)]);
  db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(0, genBlob);
  db.close();
}

describe('permanent local history archive', () => {
  it('preserves deleted conversations, subagents, and deleted project folders across restarts without storing text or double-counting', () => {
    const root = mkdtempSync(join(tmpdir(), 'agy-stats-archive-'));
    const agyDir = join(root, 'antigravity');
    const convDir = join(agyDir, 'conversations');
    const dataDir = join(root, 'plugin-data');
    const projectDir = join(root, 'TempProjectAlpha');

    mkdirSync(convDir, { recursive: true });
    mkdirSync(projectDir, { recursive: true });

    const parentId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const subId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const summariesPath = join(agyDir, 'conversation_summaries.db');
    const projectUri = pathToFileURL(projectDir).href;
    const baseSec = Math.floor(Date.now() / 1000) - 3600;

    try {
      const sdb = new DatabaseSync(summariesPath);
      sdb.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          step_count INTEGER,
          last_modified_time TEXT,
          workspace_uris TEXT,
          status TEXT,
          source TEXT,
          project_id TEXT,
          agent_name TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          last_user_input_time TEXT
        );
      `);
      const ins = sdb.prepare(`
        INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      ins.run(
        parentId,
        'CONFIDENTIAL_TITLE_MUST_NOT_BE_ARCHIVED',
        2,
        new Date(baseSec * 1000).toISOString(),
        JSON.stringify([projectUri]),
        'DONE',
        'app',
        'proj-1',
        '',
        '',
        0,
        new Date(baseSec * 1000).toISOString()
      );
      // Subagent with empty workspace_uris -> inherits parent's workspace
      ins.run(
        subId,
        'SUBAGENT_SECRET_TITLE',
        2,
        new Date((baseSec + 10) * 1000).toISOString(),
        '',
        'DONE',
        'subagent',
        'proj-1',
        'research',
        parentId,
        1,
        new Date((baseSec + 10) * 1000).toISOString()
      );
      sdb.close();

      createConversationDb(join(convDir, `${parentId}.db`), {
        sec: baseSec,
        model: 'gemini-4-neon',
        displayName: 'Gemini 4 Neon (High)',
        input: 50_000,
        cacheRead: 200_000,
        output: 10_000,
        thinking: 6_000,
      });
      createConversationDb(join(convDir, `${subId}.db`), {
        sec: baseSec + 10,
        model: 'gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen (Medium)',
        input: 20_000,
        cacheRead: 80_000,
        output: 5_000,
        thinking: 2_000,
      });

      const paths = resolvePaths({
        env: { AGY_STATS_ANTIGRAVITY_DIR: agyDir, AGY_STATS_DATA_DIR: dataDir },
      });

      // Scan #1: live conversations + existing folder
      const scanner1 = new LocalUsageScanner({ paths });
      const res1 = scanner1.scan();
      const stats1 = buildStatistics(res1, { range: 'all' });

      assert.equal(res1.audit.archivedDeletedConversations, 0);
      assert.equal(stats1.summary.sessions, 1);
      assert.equal(stats1.summary.subagents, 1);
      assert.equal(stats1.summary.prompts, 1);
      assert.equal(stats1.summary.steps, 2);
      assert.equal(stats1.summary.tokens.total, 365_000);
      assert.equal(stats1.projectBreakdown.length, 1);
      assert.equal(stats1.projectBreakdown[0].name, 'TempProjectAlpha');
      assert.equal(stats1.projectBreakdown[0].existsOnDisk, true);

      // Verify archive file exists and contains ZERO conversation title text
      assert.ok(existsSync(paths.archivePath));
      const archiveText = readFileSync(paths.archivePath, 'utf8');
      assert.ok(!archiveText.includes('CONFIDENTIAL_TITLE_MUST_NOT_BE_ARCHIVED'));
      assert.ok(!archiveText.includes('SUBAGENT_SECRET_TITLE'));

      // Scan #1b: repeat scan while live -> zero double-counting
      const res1b = scanner1.scan();
      const stats1b = buildStatistics(res1b, { range: 'all' });
      assert.equal(stats1b.summary.tokens.total, 365_000);
      assert.equal(stats1b.summary.steps, 2);

      // Simulate deleting the project folder on disk AND deleting parent + subagent in Antigravity
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(join(convDir, `${parentId}.db`), { force: true });
      rmSync(join(convDir, `${subId}.db`), { force: true });
      const sdb2 = new DatabaseSync(summariesPath);
      sdb2.exec('DELETE FROM conversation_summaries');
      sdb2.close();

      // Fresh scanner instance (simulates full restart) — both normal and force refresh
      const scanner2 = new LocalUsageScanner({ paths });
      for (const force of [false, true]) {
        const res2 = scanner2.scan({ force });
        const stats2 = buildStatistics(res2, { range: 'all' });

        assert.equal(res2.audit.archivedDeletedConversations, 2);
        assert.equal(stats2.meta.archivedDeletedConversations, 2);
        assert.equal(stats2.summary.sessions, 1);
        assert.equal(stats2.summary.subagents, 1);
        assert.equal(stats2.summary.prompts, 1);
        assert.equal(stats2.summary.steps, 2);
        assert.equal(stats2.summary.tokens.total, 365_000);
        assert.equal(stats2.summary.apiCostUsd, stats1.summary.apiCostUsd);
        assert.equal(stats2.projectBreakdown.length, 1);
        assert.equal(stats2.projectBreakdown[0].name, 'TempProjectAlpha');
        assert.equal(stats2.projectBreakdown[0].existsOnDisk, false);
        assert.equal(stats2.projectBreakdown[0].totalTokens, 365_000);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('merges archive entries without downgrading or leaking titles', () => {
    const target = {
      'conv-1': {
        sig: 's1',
        workspaces: ['file:///Users/test/RepoA'],
        parentConversationId: '',
        nestingDepth: 0,
        stepCount: 2,
        promptTimestamps: [1000],
        firstTimestampMs: 1000,
        lastTimestampMs: 2000,
        calls: [{ timestampMs: 1500, model: 'gemini-4-neon', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0 }],
        source: 'sqlite',
        archivedAtMs: 2000,
      },
    };

    const incoming = {
      // Richer version of conv-1 (2 calls) + accidental title field that must be stripped
      'conv-1': {
        title: 'SHOULD_BE_STRIPPED',
        workspaces: [],
        calls: [
          { timestampMs: 1500, model: 'gemini-4-neon', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0 },
          { timestampMs: 2500, model: 'gemini-4-neon', inputTokens: 200, outputTokens: 80, cacheReadTokens: 0 },
        ],
        promptTimestamps: [1000, 2100],
        lastTimestampMs: 2500,
      },
      // Brand new MacBook session
      'conv-2': {
        title: 'MACBOOK_SECRET_TITLE',
        workspaces: ['file:///Users/test/MacBookRepo'],
        calls: [{ timestampMs: 3000, model: 'gemini-4-hydrogen', inputTokens: 500, outputTokens: 100, cacheReadTokens: 0 }],
        promptTimestamps: [2900],
        lastTimestampMs: 3000,
      },
    };

    const res = mergeArchiveEntries(target, incoming);
    assert.deepEqual(res, { added: 1, updated: 1, skipped: 0 });
    assert.equal(target['conv-1'].calls.length, 2);
    // Preserved existing non-empty workspaces when incoming had []
    assert.deepEqual(target['conv-1'].workspaces, ['file:///Users/test/RepoA']);
    assert.equal('title' in target['conv-1'], false);
    assert.equal('title' in target['conv-2'], false);

    // Re-merging older/smaller record must NOT downgrade
    const res2 = mergeArchiveEntries(target, {
      'conv-1': {
        calls: [{ timestampMs: 1500, model: 'gemini-4-neon', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0 }],
        promptTimestamps: [1000],
        lastTimestampMs: 1500,
      },
    });
    assert.deepEqual(res2, { added: 0, updated: 0, skipped: 1 });
    assert.equal(target['conv-1'].calls.length, 2);
  });

  it('imports MacBook directory and exported JSON archive, creates backup, and live scanner reloads without clobbering', () => {
    const root = mkdtempSync(join(tmpdir(), 'agy-stats-import-'));
    const imacAgy = join(root, 'imac-agy');
    const macbookAgy = join(root, 'macbook-agy');
    const imacData = join(root, 'imac-data');
    const exportJson = join(root, 'macbook-export.json');

    mkdirSync(join(imacAgy, 'conversations'), { recursive: true });
    mkdirSync(join(macbookAgy, 'conversations'), { recursive: true });

    const imacId = '11111111-1111-1111-1111-111111111111';
    const macId1 = '22222222-2222-2222-2222-222222222222';
    const macId2 = '33333333-3333-3333-3333-333333333333';
    const baseSec = Math.floor(Date.now() / 1000) - 7200;

    const initSummaries = (dbPath, rows) => {
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          step_count INTEGER,
          last_modified_time TEXT,
          workspace_uris TEXT,
          status TEXT,
          source TEXT,
          project_id TEXT,
          agent_name TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          last_user_input_time TEXT
        );
      `);
      const ins = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const r of rows) ins.run(...r);
      db.close();
    };

    try {
      initSummaries(join(imacAgy, 'conversation_summaries.db'), [
        [imacId, 'iMac Chat', 2, new Date(baseSec * 1000).toISOString(), '["file:///Users/test/SharedProj"]', 'DONE', 'app', 'p1', '', '', 0, new Date(baseSec * 1000).toISOString()],
      ]);
      createConversationDb(join(imacAgy, 'conversations', `${imacId}.db`), {
        sec: baseSec,
        model: 'gemini-4-neon',
        displayName: 'Gemini 4 Neon (High)',
        input: 100_000,
        cacheRead: 300_000,
        output: 10_000,
        thinking: 5_000,
      });

      initSummaries(join(macbookAgy, 'conversation_summaries.db'), [
        [macId1, 'MacBook Chat 1', 2, new Date((baseSec + 60) * 1000).toISOString(), '["file:///Users/test/SharedProj"]', 'DONE', 'app', 'p1', '', '', 0, new Date((baseSec + 60) * 1000).toISOString()],
        [macId2, 'MacBook Only Proj', 2, new Date((baseSec + 120) * 1000).toISOString(), '["file:///Users/test/MacBookProj"]', 'DONE', 'app', 'p2', '', '', 0, new Date((baseSec + 120) * 1000).toISOString()],
      ]);
      createConversationDb(join(macbookAgy, 'conversations', `${macId1}.db`), {
        sec: baseSec + 60,
        model: 'gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen (Medium)',
        input: 40_000,
        cacheRead: 160_000,
        output: 5_000,
        thinking: 2_000,
      });
      createConversationDb(join(macbookAgy, 'conversations', `${macId2}.db`), {
        sec: baseSec + 120,
        model: 'claude-opus-5-5-medium',
        displayName: 'Claude Opus 5.5 (Medium)',
        input: 20_000,
        cacheRead: 80_000,
        output: 4_000,
        thinking: 1_000,
      });

      // Simulate already-running iMac MCP server scanner
      const imacPaths = resolvePaths({
        env: { AGY_STATS_ANTIGRAVITY_DIR: imacAgy, AGY_STATS_DATA_DIR: imacData },
      });
      const liveScanner = new LocalUsageScanner({ paths: imacPaths });
      const initialScan = liveScanner.scan();
      assert.equal(initialScan.conversations.length, 1);

      // Dry-run import directly from MacBook directory -> zero disk mutation
      const dryRes = importHistoryFromSource({ sourcePath: macbookAgy, dataDir: imacData, dryRun: true });
      assert.equal(dryRes.sourceType, 'directory');
      assert.equal(dryRes.added, 2);
      assert.equal(dryRes.backupPath, '');

      // Export from MacBook dir to JSON, then import from JSON
      const expRes = exportArchiveFromDir({ antigravityDir: macbookAgy, outputPath: exportJson });
      assert.equal(expRes.conversations, 2);
      assert.ok(existsSync(exportJson));
      assert.ok(!readFileSync(exportJson, 'utf8').includes('MacBook Chat 1'));

      const impRes = importHistoryFromSource({ sourcePath: exportJson, dataDir: imacData, dryRun: false });
      assert.equal(impRes.sourceType, 'archive-json');
      assert.equal(impRes.added, 2);
      assert.equal(impRes.updated, 0);
      assert.ok(impRes.backupPath && existsSync(impRes.backupPath), 'must create backup before overwriting');

      // Re-importing from directory must be a pure no-op (zero duplicates)
      const reImp = importHistoryFromSource({ sourcePath: macbookAgy, dataDir: imacData, dryRun: false });
      assert.equal(reImp.added, 0);
      assert.equal(reImp.updated, 0);
      assert.equal(reImp.skipped, 2);

      // Already-running liveScanner must automatically reload external CLI import on next scan()!
      const afterImportScan = liveScanner.scan();
      const stats = buildStatistics(afterImportScan, { range: 'all' });
      assert.equal(afterImportScan.conversations.length, 3);
      assert.equal(afterImportScan.audit.archivedDeletedConversations, 2);
      assert.equal(stats.summary.sessions, 3);
      assert.equal(stats.summary.tokens.total, 410_000 + 205_000 + 104_000);
      // SharedProj merges iMac + MacBook into 1 project row, plus MacBookProj
      assert.equal(stats.projectBreakdown.length, 2);
      const shared = stats.projectBreakdown.find((p) => p.name === 'SharedProj');
      assert.equal(shared.sessions, 2);
      assert.equal(shared.totalTokens, 615_000);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
