import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));

function createMcpRpcClient(dataDir, antigravityDir) {
  const child = spawn('bash', [join(ROOT_DIR, 'bin/agy-stats-mcp'), `--data-dir=${dataDir}`], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      AGY_STATS_ANTIGRAVITY_DIR: antigravityDir,
      AGY_STATS_APP_HTML: join(ROOT_DIR, 'dist/app.html'),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  const pending = new Map();

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    let nl = stdoutBuf.indexOf('\n');
    while (nl !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (line) {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve: res } = pending.get(msg.id);
          pending.delete(msg.id);
          res(msg);
        }
      }
      nl = stdoutBuf.indexOf('\n');
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk;
  });

  let nextId = 1;
  function request(method, params = {}) {
    const id = nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rej(new Error(`Timeout waiting for ${method} (stderr: ${stderrBuf})`));
      }, 15_000);
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          res(msg);
        },
      });
      child.stdin.write(payload);
    });
  }

  function notify(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  function close() {
    child.kill('SIGTERM');
  }

  return { request, notify, close };
}

describe('MCP server stdio integration', () => {
  it('exposes global & aux_pane entrypoints, serves single-file HTML resource, and persists preferences', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'agy-stats-mcp-'));
    const dataDir = join(tempDir, 'plugin-data');
    const antigravityDir = join(tempDir, 'antigravity');
    const client = createMcpRpcClient(dataDir, antigravityDir);

    try {
      const initRes = await client.request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'agy-stats-test', version: '1.0.0' },
      });
      assert.ok(initRes.result?.serverInfo?.name === 'agy-stats');
      client.notify('notifications/initialized', {});

      const toolsRes = await client.request('tools/list', {});
      const tools = toolsRes.result?.tools || [];
      const openTool = tools.find((t) => t.name === 'open_statistics');
      const getTool = tools.find((t) => t.name === 'get_statistics');
      const saveTool = tools.find((t) => t.name === 'save_preferences');

      assert.ok(openTool, 'open_statistics tool must be registered');
      assert.equal(openTool._meta?.ui?.resourceUri, 'ui://agy-stats/app.html');
      const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
      assert.deepEqual(entrypoints, [
        { type: 'global', title: 'Statistics' },
        { type: 'aux_pane', title: 'Statistics' },
      ]);

      assert.ok(getTool, 'get_statistics tool must be registered');
      assert.deepEqual(getTool._meta?.ui?.visibility, ['app']);
      assert.ok(saveTool, 'save_preferences tool must be registered');
      assert.deepEqual(saveTool._meta?.ui?.visibility, ['app']);

      const resList = await client.request('resources/list', {});
      const appRes = (resList.result?.resources || []).find((r) => r.uri === 'ui://agy-stats/app.html');
      assert.ok(appRes, 'ui://agy-stats/app.html resource must be listed');
      assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

      const readRes = await client.request('resources/read', { uri: 'ui://agy-stats/app.html' });
      const contentItem = readRes.result?.contents?.[0];
      assert.ok(contentItem);
      assert.equal(contentItem.mimeType, 'text/html;profile=mcp-app');
      assert.ok(contentItem.text.length > 5000);
      assert.ok(Buffer.byteLength(contentItem.text, 'utf8') < 10 * 1024 * 1024);
      assert.match(contentItem.text, /<!doctype html>/i);

      // Call open_statistics with empty {} (exactly how sidebar entrypoint invokes it)
      const openRes = await client.request('tools/call', {
        name: 'open_statistics',
        arguments: {},
      });
      assert.ok(!openRes.result?.isError);
      assert.ok(openRes.result?.content?.[0]?.text?.includes('AGY Stats'));
      const sc = openRes.result?.structuredContent;
      assert.ok(sc && typeof sc === 'object');
      assert.ok(
        sc.summary && sc.activity && sc.efficiency && Array.isArray(sc.models) && Array.isArray(sc.projectBreakdown)
      );
      const payloadBytes = Buffer.byteLength(JSON.stringify(sc), 'utf8');
      assert.ok(payloadBytes < 512 * 1024, `structuredContent too large: ${payloadBytes} bytes`);

      // Persist preferences via save_preferences
      const saveRes = await client.request('tools/call', {
        name: 'save_preferences',
        arguments: { currency: 'EUR', locale: 'tr' },
      });
      assert.deepEqual(saveRes.result?.structuredContent?.preferences, {
        currency: 'EUR',
        locale: 'tr',
      });

      const prefFile = join(dataDir, 'preferences.json');
      assert.ok(existsSync(prefFile));
      const onDisk = JSON.parse(readFileSync(prefFile, 'utf8'));
      assert.equal(onDisk.currency, 'EUR');
      assert.equal(onDisk.locale, 'tr');

      // Verify get_statistics picks up persisted preferences
      const getRes = await client.request('tools/call', {
        name: 'get_statistics',
        arguments: { range: '7d' },
      });
      assert.equal(getRes.result?.structuredContent?.meta?.range, '7d');
      assert.equal(getRes.result?.structuredContent?.meta?.preferences?.currency, 'EUR');
    } finally {
      client.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
