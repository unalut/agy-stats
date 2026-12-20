import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  decodeDurationSec,
  decodeTimestampMs,
  readString,
  readUint64Safe,
  readVarint,
} from '../src/server/proto-wire.mjs';
import {
  decodeModelUsageSlice,
  readConversationSqliteDb,
  USER_INPUT_STEP_TYPE,
} from '../src/server/sqlite-reader.mjs';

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

describe('proto-wire & sqlite-reader', () => {
  it('decodes varint, string, timestamp, and duration accurately', () => {
    const buf = encodeVarint(123456);
    assert.equal(readVarint(buf, { off: 0 }, buf.length), 123456n);
    assert.equal(readUint64Safe(buf, { off: 0 }, buf.length), 123456);

    const strBuf = Buffer.concat([encodeVarint(5), Buffer.from('hello')]);
    assert.equal(readString(strBuf, { off: 0 }, strBuf.length), 'hello');

    const ts = encodeTimestamp(1765900000, 500_000_000);
    assert.equal(decodeTimestampMs(ts, { off: 0 }, ts.length), 1765900000500);

    const dur = encodeTimestamp(2, 250_000_000);
    assert.equal(decodeDurationSec(dur, { off: 0 }, dur.length), 2.25);
  });

  it('decodes ModelUsage without mistaking provider enum field 6 for cache writes', () => {
    const usageBlob = Buffer.concat([
      fieldVarint(1, 1437), // MODEL_PLACEHOLDER_M437
      fieldVarint(2, 4000), // inputTokens
      fieldVarint(3, 800), // outputTokens
      fieldVarint(5, 19000), // cacheReadTokens
      fieldVarint(6, 24), // provider enum — NOT cacheWriteTokens
      fieldVarint(9, 500), // thinkingOutputTokens
      fieldVarint(10, 300), // responseOutputTokens
    ]);
    const decoded = decodeModelUsageSlice(usageBlob, { off: 0 }, usageBlob.length);
    assert.equal(decoded.model, 'MODEL_PLACEHOLDER_M437');
    assert.equal(decoded.inputTokens, 4000);
    assert.equal(decoded.outputTokens, 800);
    assert.equal(decoded.cacheReadTokens, 19000);
    assert.equal(decoded.cacheWriteTokens, 0);
    assert.equal(decoded.thinkingOutputTokens, 500);
    assert.equal(decoded.responseOutputTokens, 300);
  });

  it('reads SQLite DB read-only, counts user prompts (step_type=14), and skips cloned forked steps', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-stats-reader-'));
    const dbPath = join(dir, '11111111-1111-1111-1111-111111111111.db');
    try {
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE trajectory_meta (trajectory_type INTEGER);
        CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB);
        CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
      `);
      db.prepare('INSERT INTO trajectory_meta (trajectory_type) VALUES (?)').run(1);

      const t1 = 1765880000; // sec
      const t2 = 1765880010;
      const t3 = 1765880020;

      // Step 0: Cloned user prompt from another conversation (must be skipped!)
      const clonedStepMeta = Buffer.concat([
        fieldBytes(1, encodeTimestamp(t1 - 100)),
        fieldBytes(20, Buffer.concat([fieldVarint(2, 0), fieldString(4, '99999999-9999-9999-9999-999999999999')])),
      ]);
      db.prepare('INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)').run(
        0,
        USER_INPUT_STEP_TYPE,
        3,
        clonedStepMeta
      );

      // Step 1: Real user prompt in this conversation
      const prompt1Meta = Buffer.concat([
        fieldBytes(1, encodeTimestamp(t1)),
        fieldBytes(20, Buffer.concat([fieldVarint(2, 1), fieldString(4, '11111111-1111-1111-1111-111111111111')])),
      ]);
      db.prepare('INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)').run(
        1,
        USER_INPUT_STEP_TYPE,
        3,
        prompt1Meta
      );

      // Step 2: Model generation step
      const genStepMeta = Buffer.concat([
        fieldBytes(1, encodeTimestamp(t2)),
        fieldBytes(32, encodeTimestamp(t2)),
        fieldBytes(7, encodeTimestamp(t2 + 4)),
      ]);
      db.prepare('INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)').run(2, 15, 3, genStepMeta);

      // Step 3: Second user prompt
      const prompt2Meta = Buffer.concat([fieldBytes(1, encodeTimestamp(t3))]);
      db.prepare('INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)').run(
        3,
        USER_INPUT_STEP_TYPE,
        3,
        prompt2Meta
      );

      // gen_metadata linked to step 2
      const usageBlob = Buffer.concat([
        fieldVarint(1, 1437),
        fieldVarint(2, 2500),
        fieldVarint(3, 600),
        fieldVarint(5, 17500),
        fieldVarint(6, 24),
        fieldVarint(9, 360),
        fieldVarint(10, 240),
      ]);
      const chatBlob = Buffer.concat([
        fieldBytes(4, usageBlob),
        fieldBytes(11, encodeTimestamp(0, 800_000_000)), // ttft = 0.8s
        fieldBytes(12, encodeTimestamp(3, 200_000_000)), // streaming = 3.2s
        fieldString(19, 'gemini-4-neon'),
        fieldString(21, 'Gemini 4 Neon (High)'),
      ]);
      const genBlob = Buffer.concat([fieldBytes(1, chatBlob), fieldVarint(2, 2)]);
      db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(0, genBlob);
      db.close();

      const parsed = readConversationSqliteDb(dbPath, '11111111-1111-1111-1111-111111111111');
      assert.ok(parsed);
      assert.equal(parsed.stepCount, 3); // skipped cloned step 0
      assert.equal(parsed.promptTimestamps.length, 2);
      assert.equal(parsed.promptTimestamps[0], t1 * 1000);
      assert.equal(parsed.promptTimestamps[1], t3 * 1000);
      assert.equal(parsed.calls.length, 1);
      assert.equal(parsed.calls[0].model, 'gemini-4-neon');
      assert.equal(parsed.calls[0].modelDisplayName, 'Gemini 4 Neon (High)');
      assert.equal(parsed.calls[0].inputTokens, 2500);
      assert.equal(parsed.calls[0].cacheReadTokens, 17500);
      assert.equal(parsed.calls[0].cacheWriteTokens, 0);
      assert.equal(parsed.calls[0].outputTokens, 600);
      assert.equal(parsed.calls[0].thinkingTokens, 360);
      assert.equal(parsed.calls[0].ttftSec, 0.8);
      assert.equal(parsed.calls[0].streamingSec, 3.2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
