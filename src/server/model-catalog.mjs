/**
 * @fileoverview Offline model normalization, effort/provider splitting,
 * and API-equivalent cost calculation. Makes zero network calls.
 */

import { existsSync, readFileSync } from 'node:fs';
import { PRICING_CATALOG_PATH } from './paths.mjs';

export const USD_TO_EUR_RATE = 0.92;

const FALLBACK_CATALOG = {
  catalogVersion: '2026.12.19.1',
  updatedAt: '2026-12-19',
  pricing: {
    'gemini-4-neon': { input: 3.0, cache: 0.15, output: 15.0, short: 'Gemini 4 Neon', family: 'Gemini' },
    'gemini-4-carbon': { input: 4.0, cache: 0.2, output: 20.0, short: 'Gemini 4 Carbon', family: 'Gemini' },
    'gemini-4-argon': { input: 4.0, cache: 0.2, output: 20.0, short: 'Gemini 4 Argon', family: 'Gemini' },
    'gemini-4-hydrogen': { input: 1.5, cache: 0.075, output: 7.5, short: 'Gemini 4 Hydrogen', family: 'Gemini' },
    'gemini-4-helium': { input: 1.5, cache: 0.075, output: 7.5, short: 'Gemini 4 Helium', family: 'Gemini' },
    'gemini-3.8-flash': { input: 0.75, cache: 0.075, output: 3.75, short: 'Gemini 3.8 Flash', family: 'Gemini' },
    'gemini-2.5-pro': { input: 1.25, cache: 0.125, output: 10.0, short: 'Gemini 2.5 Pro', family: 'Gemini' },
    'gemini-2.5-flash': { input: 0.3, cache: 0.03, output: 2.5, short: 'Gemini 2.5 Flash', family: 'Gemini' },
    'claude-opus-5-5': { input: 4.0, cache: 0.2, output: 20.0, short: 'Claude Opus 5.5', family: 'Claude' },
    'claude-sonnet-5-5': { input: 2.0, cache: 0.1, output: 10.0, short: 'Claude Sonnet 5.5', family: 'Claude' },
    'claude-sonnet-4-6': { input: 3.0, cache: 0.3, output: 15.0, short: 'Claude Sonnet 4.6', family: 'Claude' },
  },
  placeholders: {},
};

const STATIC_ENUM_MAP = Object.freeze({
  MODEL_GOOGLE_GEMINI_2_5_PRO: { modelId: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  MODEL_GOOGLE_GEMINI_2_5_FLASH: { modelId: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING: { modelId: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Thinking)' },
  MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING_TOOLS: { modelId: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE: { modelId: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' },
  MODEL_CLAUDE_4_SONNET: { modelId: 'claude-sonnet-4', label: 'Claude 4 Sonnet' },
  MODEL_CLAUDE_4_SONNET_THINKING: { modelId: 'claude-sonnet-4-thinking', label: 'Claude 4 Sonnet (Thinking)' },
  MODEL_CLAUDE_4_OPUS: { modelId: 'claude-opus-4', label: 'Claude 4 Opus' },
  MODEL_CLAUDE_4_OPUS_THINKING: { modelId: 'claude-opus-4-thinking', label: 'Claude 4 Opus (Thinking)' },
  MODEL_CLAUDE_4_5_SONNET: { modelId: 'claude-sonnet-4-5', label: 'Claude 4.5 Sonnet' },
  MODEL_CLAUDE_4_5_SONNET_THINKING: { modelId: 'claude-sonnet-4-5-thinking', label: 'Claude 4.5 Sonnet (Thinking)' },
  MODEL_CLAUDE_4_5_HAIKU: { modelId: 'claude-haiku-4-5', label: 'Claude 4.5 Haiku' },
  MODEL_CLAUDE_4_5_HAIKU_THINKING: { modelId: 'claude-haiku-4-5-thinking', label: 'Claude 4.5 Haiku (Thinking)' },
  MODEL_OPENAI_GPT_OSS_120B_MEDIUM: { modelId: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' },
});

let cachedCatalog = null;

export function loadPricingCatalog(catalogPath = PRICING_CATALOG_PATH) {
  if (cachedCatalog && catalogPath === PRICING_CATALOG_PATH) return cachedCatalog;
  let parsed = FALLBACK_CATALOG;
  if (catalogPath && existsSync(catalogPath)) {
    try {
      const json = JSON.parse(readFileSync(catalogPath, 'utf8'));
      if (json && typeof json.pricing === 'object') {
        parsed = {
          pricing: json.pricing || {},
          placeholders: json.placeholders || {},
          catalogVersion: json.catalogVersion || '2026.12.19.1',
          updatedAt: json.updatedAt || '2026-12-19',
        };
      }
    } catch {
      // Fallback to built-in catalog
    }
  }
  if (catalogPath === PRICING_CATALOG_PATH) {
    cachedCatalog = parsed;
  }
  return parsed;
}

export function prettifyModelName(id) {
  if (!id || id === 'unknown') return 'Unknown Model';
  let cleaned = String(id)
    .trim()
    .replace(/^models\//i, '');

  // Strip internal experiment/tier suffixes before formatting
  cleaned = cleaned
    .replace(/-tiered(?=-|$)/gi, '')
    .replace(/-exp-[a-z0-9]+$/gi, '')
    .replace(/-(?:control|trial|preview)$/gi, '')
    .replace(/-(?:n|r|b)$/gi, '');

  // Convert version hyphens like 5-5 or 4-6 into 5.5 / 4.6 before turning hyphens into spaces
  let prev = '';
  while (prev !== cleaned) {
    prev = cleaned;
    cleaned = cleaned.replace(/(\d)-(\d)/g, '$1.$2');
  }

  return cleaned
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bGpt\b/g, 'GPT')
    .replace(/\bOss\b/g, 'OSS')
    .replace(/\bXhigh\b/gi, 'XHigh');
}

export function splitModelLabelAndEffort(label, modelId = '') {
  const raw = String(label || '').trim();
  let baseName = raw;
  let effort = '';

  // Match trailing parenthetical effort or mode: e.g. "Gemini 4 Neon (High)", "Orchestrator (Neon)"
  const parenMatch = baseName.match(/^(.*?)\s*\((Low|Medium|High|XHigh|Extra|Thinking|Orchestrator|Default)\)\s*$/i);
  if (parenMatch) {
    baseName = parenMatch[1].trim();
    effort = parenMatch[2].toLowerCase();
  } else {
    // Match trailing standalone effort word: e.g. "Claude Opus 5.5 Medium"
    const tailMatch = baseName.match(/^(.*?)\s+(Low|Medium|High|XHigh|Thinking)\s*$/i);
    if (tailMatch && tailMatch[1].trim().length >= 3) {
      baseName = tailMatch[1].trim();
      effort = tailMatch[2].toLowerCase();
    }
  }

  // Fallback effort extraction from canonical modelId if label had none
  if (!effort && modelId) {
    const idEffort = String(modelId).toLowerCase().match(/(?:^|[-_])(xhigh|high|medium|low|thinking)$/);
    if (idEffort) {
      effort = idEffort[1];
    }
  }

  if (effort === 'xhigh') effort = 'xhigh';
  return {
    baseName: baseName || raw || 'Unknown Model',
    effort,
  };
}

function findPricingEntry(pricing, canonicalId) {
  if (!canonicalId || !pricing) return null;
  const lower = canonicalId.toLowerCase();
  if (pricing[lower]) return pricing[lower];
  const stripped = lower
    .replace(/-tiered(?=-|$)/g, '')
    .replace(/-exp-[a-z0-9]+$/g, '')
    .replace(/-(?:trial|control|preview|exp|n|r|b)$/g, '')
    .replace(/-\d{8}$/g, '');
  if (pricing[stripped]) return pricing[stripped];

  let bestKey = '';
  for (const key of Object.keys(pricing)) {
    if (lower.startsWith(key) || stripped.startsWith(key)) {
      if (key.length > bestKey.length) bestKey = key;
    }
  }
  if (bestKey) return pricing[bestKey];

  for (const suffix of ['-medium', '-high', '-low']) {
    if (pricing[`${stripped}${suffix}`]) return pricing[`${stripped}${suffix}`];
    if (pricing[`${lower}${suffix}`]) return pricing[`${lower}${suffix}`];
  }
  return null;
}

function selectActiveRate(entry, timestampMs) {
  if (!entry) return null;
  if (Array.isArray(entry.phases) && entry.phases.length > 0 && timestampMs > 0) {
    for (const phase of entry.phases) {
      const fromMs = phase.from ? Date.parse(phase.from) : 0;
      const untilMs = phase.until ? Date.parse(phase.until) : Infinity;
      if (timestampMs >= fromMs && timestampMs < untilMs) {
        return {
          input: Number(phase.input) || 0,
          cache: Number(phase.cache) || 0,
          output: Number(phase.output) || 0,
        };
      }
    }
  }
  return {
    input: Number(entry.input) || 0,
    cache: Number(entry.cache) || 0,
    output: Number(entry.output) || 0,
  };
}

function providerLabelForFamily(family) {
  if (family === 'Gemini') return 'Google';
  if (family === 'Claude') return 'Anthropic';
  if (family === 'OpenAI') return 'OpenAI';
  return 'Other';
}

export function resolveModelInfo(rawModel, displayNameHint = '', catalog = loadPricingCatalog()) {
  const raw = String(rawModel || '').trim();
  const cleanRaw = raw.replace(/^models\//i, '');
  let modelId = cleanRaw || 'unknown';
  let label = String(displayNameHint || '').trim();

  if (catalog.placeholders?.[cleanRaw]) {
    const ph = catalog.placeholders[cleanRaw];
    modelId = ph.modelId || modelId;
    if (!label && ph.label) label = ph.label;
  } else if (STATIC_ENUM_MAP[cleanRaw]) {
    modelId = STATIC_ENUM_MAP[cleanRaw].modelId;
    if (!label) label = STATIC_ENUM_MAP[cleanRaw].label;
  }

  const normalizedId = modelId.toLowerCase();
  const entry = findPricingEntry(catalog.pricing, normalizedId);
  const family =
    entry?.family ||
    (/claude|opus|sonnet|haiku/i.test(normalizedId)
      ? 'Claude'
      : /gpt|openai|^o[134]\b/i.test(normalizedId)
        ? 'OpenAI'
        : /gemini|neon|carbon|argon|hydrogen|helium|orchestrator/i.test(normalizedId)
          ? 'Gemini'
          : 'Other');

  if (!label) {
    label = prettifyModelName(normalizedId);
  }

  const { baseName, effort } = splitModelLabelAndEffort(label, normalizedId);
  const providerLabel = providerLabelForFamily(family);
  const groupKey = `${family.toLowerCase()}::${baseName.toLowerCase()}::${effort.toLowerCase()}`;

  return {
    rawModel: raw || 'unknown',
    modelId: normalizedId,
    groupKey,
    label,
    baseName,
    effort,
    family,
    providerLabel,
    pricingEntry: entry,
  };
}

export function calculateCallCostUsd(call, modelInfo) {
  const rate = selectActiveRate(modelInfo?.pricingEntry, call?.timestampMs || 0);
  if (!rate) return null;
  const inputTokens = Math.max(0, Number(call?.inputTokens) || 0);
  const cacheReadTokens = Math.max(0, Number(call?.cacheReadTokens) || 0);
  const outputTokens = Math.max(0, Number(call?.outputTokens) || 0);

  const cost =
    (inputTokens * rate.input + cacheReadTokens * rate.cache + outputTokens * rate.output) / 1_000_000;
  return Number.isFinite(cost) && cost >= 0 ? cost : null;
}
