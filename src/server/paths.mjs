/**
 * @fileoverview Local path resolution for AGY Stats.
 * Strictly read-only paths for Antigravity data; writable paths are isolated
 * to AGY Stats' own plugin data directory.
 */

import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRICING_CATALOG_PATH = fileURLToPath(new URL('./pricing-catalog.json', import.meta.url));
export const DEFAULT_APP_HTML_PATH = fileURLToPath(new URL('../../dist/app.html', import.meta.url));

export function resolvePaths({ env = process.env, homeDir = homedir(), dataDirOverride = '' } = {}) {
  const antigravityDir = env.AGY_STATS_ANTIGRAVITY_DIR || join(homeDir, '.gemini', 'antigravity');
  const dataDir =
    dataDirOverride ||
    env.AGY_STATS_DATA_DIR ||
    join(antigravityDir, 'plugin_data', 'agy-stats');

  return {
    antigravityDir,
    summariesDbPath: join(antigravityDir, 'conversation_summaries.db'),
    conversationsDir: join(antigravityDir, 'conversations'),
    brainDir: join(antigravityDir, 'brain'),
    dataDir,
    cachePath: join(dataDir, 'scan-cache.json'),
    archivePath: join(dataDir, 'history-archive.json'),
    preferencesPath: join(dataDir, 'preferences.json'),
    pricingCatalogPath: env.AGY_STATS_PRICING_CATALOG || PRICING_CATALOG_PATH,
    defaultAppHtmlPath: env.AGY_STATS_APP_HTML || DEFAULT_APP_HTML_PATH,
  };
}

export function ensureDir(dir) {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
}
