/**
 * @fileoverview Localhost-only (127.0.0.1) preview HTTP server for visual QA
 * and standalone local inspection of the bundled AGY Stats UI.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { buildStatistics } from './aggregator.mjs';
import { loadPricingCatalog } from './model-catalog.mjs';
import { resolvePaths } from './paths.mjs';
import { loadPreferences, savePreferences } from './preferences.mjs';
import { LocalUsageScanner } from './scanner.mjs';

const PORT = Number(process.env.PORT || 4179);
const HOST = '127.0.0.1';

const paths = resolvePaths();
const scanner = new LocalUsageScanner({ paths });
const catalog = loadPricingCatalog(paths.pricingCatalogPath);

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/app.html')) {
    if (!existsSync(paths.defaultAppHtmlPath)) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('dist/app.html not found. Run `npm run build` first.');
      return;
    }
    const html = readFileSync(paths.defaultAppHtmlPath, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(html);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/stats') {
    const range = url.searchParams.get('range') || 'all';
    const startDate = url.searchParams.get('startDate') || '';
    const endDate = url.searchParams.get('endDate') || '';
    const project = url.searchParams.get('project') || 'all';
    const force = url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true';
    const scanResult = scanner.scan({ force });
    const preferences = loadPreferences(paths.preferencesPath);
    const stats = buildStatistics(scanResult, {
      range,
      startDate,
      endDate,
      project,
      catalog,
      preferences,
    });
    sendJson(res, 200, stats);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/preferences') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 16_384) req.destroy();
    });
    req.on('end', () => {
      try {
        const patch = raw ? JSON.parse(raw) : {};
        const preferences = savePreferences(paths.preferencesPath, paths.dataDir, patch);
        sendJson(res, 200, { preferences });
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON' });
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.error(`AGY Stats preview listening on http://${HOST}:${PORT}/?preview=1`);
});
