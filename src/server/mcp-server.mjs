/**
 * @fileoverview Stdio MCP server for AGY Stats (Antigravity MCP App plugin).
 * Exposes:
 * - Resource `ui://agy-stats/app.html` (`text/html;profile=mcp-app`)
 * - Tool `open_statistics` with `global` (left sidebar) and `aux_pane` entrypoints
 * - App-only tools `get_statistics` and `save_preferences`
 *
 * Strictly read-only on local Antigravity databases; zero outbound network calls.
 * Never writes anything to stdout except MCP JSON-RPC frames.
 */

import { existsSync, readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { buildStatistics } from './aggregator.mjs';
import { loadPricingCatalog } from './model-catalog.mjs';
import { resolvePaths } from './paths.mjs';
import { loadPreferences, savePreferences } from './preferences.mjs';
import { LocalUsageScanner } from './scanner.mjs';

const APP_URI = 'ui://agy-stats/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

function parseDataDirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
    if (arg === '--data-dir' && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith('--data_dir=')) {
      return arg.slice('--data_dir='.length);
    }
  }
  return '';
}

function formatCompactForText(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function buildTextSummary(stats) {
  const s = stats.summary;
  const e = stats.efficiency;
  const prefs = stats.meta.preferences;
  const sym = prefs.currency === 'EUR' ? '€' : '$';
  const rate = prefs.currency === 'EUR' ? stats.meta.fxRateEur : 1;
  const costVal = s.apiCostUsd * rate;
  const costLabel = `${sym}${costVal.toFixed(2)} (API est.)`;
  const topModel = stats.models[0] ? `${stats.models[0].label} (${formatCompactForText(stats.models[0].totalTokens)})` : 'none';
  return [
    `AGY Stats (${stats.meta.range}, project: ${stats.meta.project}):`,
    `Sessions: ${s.sessions} (Subagents: ${s.subagents}), Prompts: ${s.prompts}, Steps: ${s.steps}`,
    `Tokens: ${formatCompactForText(s.tokens.total)} (Input ${formatCompactForText(s.tokens.input)}, Output ${formatCompactForText(s.tokens.output)}, Cache ${formatCompactForText(s.tokens.cacheRead)})`,
    `Cost: ${costLabel}, Cache hit: ${e.cacheHitRatePct}%, Reasoning share: ${e.reasoningSharePct}%`,
    `Active days: ${s.activeDays}, Longest streak: ${s.longestStreakDays}d, Top model: ${topModel}`,
  ].join('\n');
}

const dataDirOverride = parseDataDirArg(process.argv.slice(2));
const paths = resolvePaths({ dataDirOverride });
const scanner = new LocalUsageScanner({ paths });
const catalog = loadPricingCatalog(paths.pricingCatalogPath);

const server = new McpServer(
  {
    name: 'agy-stats',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

server.registerResource(
  'AGY Stats',
  APP_URI,
  {
    title: 'AGY Stats',
    description: '100% local, read-only Antigravity usage statistics dashboard',
    mimeType: APP_MIME,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = process.env.AGY_STATS_APP_HTML || paths.defaultAppHtmlPath;
    if (!existsSync(htmlPath)) {
      throw new Error(`AGY Stats UI bundle not found at ${htmlPath}. Run "npm run build" first.`);
    }
    const html = readFileSync(htmlPath, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  }
);

const RANGE_ENUM = z.enum(['today', '7d', '30d', '90d', 'all', 'custom']);

function computeStatsPayload(args = {}) {
  const force = Boolean(args?.forceRefresh);
  const scanResult = scanner.scan({ force });
  const preferences = loadPreferences(paths.preferencesPath);
  return buildStatistics(scanResult, {
    range: args?.range || 'all',
    startDate: args?.startDate || '',
    endDate: args?.endDate || '',
    project: args?.project || 'all',
    catalog,
    preferences,
  });
}

server.registerTool(
  'open_statistics',
  {
    title: 'Statistics',
    description:
      'Open the local Antigravity usage statistics dashboard showing sessions, prompts, tokens, estimated API cost, daily activity, efficiency metrics, and model breakdown.',
    inputSchema: {
      range: RANGE_ENUM.optional().describe('Time range filter: today, 7d, 30d, 90d, all, or custom'),
      startDate: z.string().optional().describe('Start date (YYYY-MM-DD) when range is custom'),
      endDate: z.string().optional().describe('End date (YYYY-MM-DD) when range is custom'),
      project: z.string().optional().describe('Workspace project key or "all"'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Statistics' },
          { type: 'aux_pane', title: 'Statistics' },
        ],
      },
    },
  },
  async (args) => {
    const stats = computeStatsPayload(args || {});
    return {
      content: [{ type: 'text', text: buildTextSummary(stats) }],
      structuredContent: stats,
    };
  }
);

server.registerTool(
  'get_statistics',
  {
    title: 'Get Statistics Data',
    description: 'App-only tool to fetch filtered local Antigravity usage statistics.',
    inputSchema: {
      range: RANGE_ENUM.optional(),
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      project: z.string().optional(),
      forceRefresh: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const stats = computeStatsPayload(args || {});
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: stats,
    };
  }
);

server.registerTool(
  'save_preferences',
  {
    title: 'Save Statistics Preferences',
    description: 'App-only tool to persist currency and language preferences locally.',
    inputSchema: {
      currency: z.enum(['USD', 'EUR']).optional(),
      locale: z.enum(['en', 'tr']).optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const updated = savePreferences(paths.preferencesPath, paths.dataDir, args || {});
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: { preferences: updated },
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
