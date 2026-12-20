/**
 * @fileoverview Local persistent UI preferences stored exclusively in AGY Stats'
 * own plugin data directory.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { ensureDir } from './paths.mjs';

export const DEFAULT_PREFERENCES = Object.freeze({
  currency: 'USD',
  locale: 'en',
});

const ALLOWED_CURRENCIES = new Set(['USD', 'EUR']);
const ALLOWED_LOCALES = new Set(['en', 'tr']);

export function sanitizePreferences(raw, base = DEFAULT_PREFERENCES) {
  const result = {
    currency: base.currency || DEFAULT_PREFERENCES.currency,
    locale: base.locale || DEFAULT_PREFERENCES.locale,
  };
  if (!raw || typeof raw !== 'object') return result;

  if (typeof raw.currency === 'string' && ALLOWED_CURRENCIES.has(raw.currency)) {
    result.currency = raw.currency;
  }
  if (typeof raw.locale === 'string' && ALLOWED_LOCALES.has(raw.locale)) {
    result.locale = raw.locale;
  }
  return result;
}

export function loadPreferences(preferencesPath) {
  if (!preferencesPath || !existsSync(preferencesPath)) {
    return { ...DEFAULT_PREFERENCES };
  }
  try {
    const parsed = JSON.parse(readFileSync(preferencesPath, 'utf8'));
    return sanitizePreferences(parsed, DEFAULT_PREFERENCES);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(preferencesPath, dataDir, patch) {
  const current = loadPreferences(preferencesPath);
  const next = sanitizePreferences(patch, current);
  try {
    ensureDir(dataDir);
    const tmpPath = `${preferencesPath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    renameSync(tmpPath, preferencesPath);
  } catch {
    // Non-fatal if data dir is temporarily unwritable
  }
  return next;
}
