export type Locale = 'en' | 'tr';
export type Currency = 'USD' | 'EUR';
export type RangeKey = 'today' | '7d' | '30d' | '90d' | 'all' | 'custom';
export type ActivityMetric = 'steps' | 'tokens';
export type BreakdownTab = 'tokens' | 'cost' | 'project';
export type ProjectSortKey = 'tokens' | 'cost';

export interface Preferences {
  currency: Currency;
  locale: Locale;
}

export interface ActivityBucket {
  key: string;
  label: string;
  dateKey: string;
  steps: number;
  prompts: number;
  sessions: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface TokenSegment {
  key: 'input' | 'output' | 'cacheRead' | 'cacheWrite';
  tokens: number;
  pct: number;
}

export interface ModelRow {
  key: string;
  baseName: string;
  effort: string;
  label: string;
  family: string;
  providerLabel: string;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  responseOutputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  cacheHitRatePct: number;
  costUsd: number;
  pricedCalls: number;
  avgTps: number | null;
  avgStreamingTps: number | null;
  medianTtftSec: number | null;
}

export interface ProjectTopModel {
  baseName: string;
  effort: string;
  label: string;
  totalTokens: number;
  costUsd: number;
}

export interface ProjectBreakdownRow {
  key: string;
  name: string;
  path: string;
  existsOnDisk: boolean | null;
  sessions: number;
  subagents: number;
  prompts: number;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  cacheHitRatePct: number;
  costUsd: number;
  topModels: ProjectTopModel[];
}

export interface ProjectOption {
  key: string;
  name: string;
  existsOnDisk?: boolean | null;
  sessionCount: number;
}

export interface StatsPayload {
  summary: {
    sessions: number;
    subagents: number;
    prompts: number;
    subagentPrompts: number;
    steps: number;
    tokens: {
      total: number;
      input: number;
      output: number;
      reasoning: number;
      responseOutput: number;
      cacheRead: number;
      cacheWrite: number;
    };
    apiCostUsd: number;
    activeDays: number;
    longestStreakDays: number;
    currentStreakDays: number;
  };
  activity: {
    granularity: 'daily' | 'hourly';
    startDateKey: string;
    endDateKey: string;
    maxSteps: number;
    maxTokens: number;
    buckets: ActivityBucket[];
  };
  tokenComposition: TokenSegment[];
  efficiency: {
    cacheHitRatePct: number;
    costPerSessionUsd: number;
    costPerMillionTokensUsd: number;
    tokensPerSession: number;
    stepsPerSession: number;
    reasoningSharePct: number;
  };
  models: ModelRow[];
  projectBreakdown: ProjectBreakdownRow[];
  projects: ProjectOption[];
  meta: {
    generatedAtMs: number;
    range: RangeKey;
    startDate: string;
    endDate: string;
    project: string;
    granularity: 'daily' | 'hourly';
    fxRateEur: number;
    pricingCatalogVersion?: string;
    pricingUpdatedAt?: string;
    totalConversationsScanned: number;
    archivedDeletedConversations?: number;
    scanDurationMs: number;
    cacheHits: number;
    cacheMisses: number;
    preferences: Preferences;
  };
}

export const I18N = {
  en: {
    title: 'Statistics',
    ranges: {
      today: 'Today',
      '7d': '7d',
      '30d': '30d',
      '90d': '90d',
      all: 'All time',
      custom: 'Custom',
    },
    allProjects: 'All projects',
    unassignedProject: 'Unassigned',
    updated: 'Updated',
    refresh: 'Refresh statistics',
    apply: 'Apply',
    from: 'From',
    to: 'To',
    sessions: 'Sessions',
    subagents: 'Subagents',
    prompts: 'Prompts',
    tokens: 'Tokens',
    input: 'Input',
    output: 'Output',
    cache: 'Cache',
    cost: 'Cost',
    apiEstBadge: 'API est.',
    activeDays: 'Active days',
    longestStreak: 'Longest streak (days)',
    currentStreak: 'Current streak',
    dailyActivity: 'Daily activity',
    dailyModelSteps: 'Daily model steps',
    hourlyModelSteps: 'Hourly model steps',
    dailyTokens: 'Daily tokens',
    hourlyTokens: 'Hourly tokens',
    steps: 'Steps',
    tokenComposition: 'Token composition',
    outputReasoning: 'Output + reasoning',
    cacheReads: 'Cache reads',
    cacheWrites: 'Cache writes',
    efficiency: 'Efficiency',
    cacheHitRate: 'Cache hit rate',
    costPerSession: 'Cost per session',
    costPerMillionTokens: 'Cost per 1M tokens',
    tokensPerSession: 'Tokens per session',
    stepsPerSession: 'Steps per session',
    reasoningShare: 'Reasoning share',
    models: 'Models',
    projectsHeading: 'Projects',
    sortTokens: 'Tokens',
    sortCost: 'Cost',
    tabProject: 'Project',
    projectCount: 'projects',
    deletedBadge: 'deleted',
    deletedFolderNote: 'Folder removed from disk — historical usage preserved',
    includesDeletedFolders: 'includes deleted folders',
    tokensUnit: 'tokens',
    noProjects: 'No project usage in this range.',
    folderPath: 'Folder path',
    topModels: 'Top models',
    filterProject: 'Filter dashboard',
    clearProjectFilter: 'Show all projects',
    sortBy: 'Sort',
    reasoning: 'Reasoning',
    response: 'Response',
    avgTps: 'Avg TPS',
    medianTtft: 'Median TTFT',
    noActivity: 'No activity recorded in this range.',
    noModels: 'No model usage in this range.',
    footerApi: '100% local · read-only · includes deleted sessions & folders · offline API estimate',
    footerCostDisclaimer:
      'Estimated costs are based on approximate public online API rates (as if this usage were billed directly via provider APIs) — not actual Antigravity billing.',
    archivedLabel: 'archived',
    pricesLabel: 'Prices',
    fxNote: '1 USD ≈ 0.92 EUR',
    loading: 'Loading statistics…',
    errorLoad: 'Unable to load local statistics.',
    retry: 'Retry',
  },
  tr: {
    title: 'İstatistikler',
    ranges: {
      today: 'Bugün',
      '7d': '7 gün',
      '30d': '30 gün',
      '90d': '90 gün',
      all: 'Tüm zamanlar',
      custom: 'Özel',
    },
    allProjects: 'Tüm projeler',
    unassignedProject: 'Atanmamış',
    updated: 'Güncellendi',
    refresh: 'İstatistikleri yenile',
    apply: 'Uygula',
    from: 'Başlangıç',
    to: 'Bitiş',
    sessions: 'Oturumlar',
    subagents: 'Alt ajanlar',
    prompts: 'İstemler',
    tokens: 'Tokenlar',
    input: 'Girdi',
    output: 'Çıktı',
    cache: 'Önbellek',
    cost: 'Maliyet',
    apiEstBadge: 'Tahmini API',
    activeDays: 'Aktif günler',
    longestStreak: 'En uzun seri (gün)',
    currentStreak: 'Mevcut seri',
    dailyActivity: 'Günlük etkinlik',
    dailyModelSteps: 'Günlük model adımları',
    hourlyModelSteps: 'Saatlik model adımları',
    dailyTokens: 'Günlük tokenlar',
    hourlyTokens: 'Saatlik tokenlar',
    steps: 'Adımlar',
    tokenComposition: 'Token bileşimi',
    outputReasoning: 'Çıktı + akıl yürütme',
    cacheReads: 'Önbellek okumaları',
    cacheWrites: 'Önbellek yazmaları',
    efficiency: 'Verimlilik',
    cacheHitRate: 'Önbellek isabet oranı',
    costPerSession: 'Oturum başına maliyet',
    costPerMillionTokens: '1 milyon token başına maliyet',
    tokensPerSession: 'Oturum başına token',
    stepsPerSession: 'Oturum başına adım',
    reasoningShare: 'Akıl yürütme payı',
    models: 'Modeller',
    projectsHeading: 'Projeler',
    sortTokens: 'Token',
    sortCost: 'Maliyet',
    tabProject: 'Proje',
    projectCount: 'proje',
    deletedBadge: 'silindi',
    deletedFolderNote: 'Klasör diskten silinmiş — geçmiş kullanım korunuyor',
    includesDeletedFolders: 'silinen klasörler dahil',
    tokensUnit: 'token',
    noProjects: 'Bu aralıkta proje kullanımı yok.',
    folderPath: 'Klasör yolu',
    topModels: 'En çok kullanılan modeller',
    filterProject: 'Paneli filtrele',
    clearProjectFilter: 'Tüm projeleri göster',
    sortBy: 'Sırala',
    reasoning: 'Akıl yürütme',
    response: 'Yanıt',
    avgTps: 'Ort. TPS',
    medianTtft: 'Medyan TTFT',
    noActivity: 'Bu aralıkta etkinlik kaydı yok.',
    noModels: 'Bu aralıkta model kullanımı yok.',
    footerApi: '%100 yerel · salt-okunur · silinen oturumlar ve klasörler dahil · çevrimdışı API tahmini',
    footerCostDisclaimer:
      'Tahmini maliyetler internetteki genel API fiyatlarına göre hesaplanır (bu kullanım doğrudan API üzerinden yapılsaydı geçerli olacak yaklaşık tutar) — gerçek Antigravity faturasını yansıtmaz.',
    archivedLabel: 'arşiv',
    pricesLabel: 'Fiyatlar',
    fxNote: '1 USD ≈ 0,92 EUR',
    loading: 'İstatistikler yükleniyor…',
    errorLoad: 'Yerel istatistikler yüklenemedi.',
    retry: 'Tekrar dene',
  },
} as const;

export function localeTag(locale: Locale): string {
  return locale === 'tr' ? 'tr-TR' : 'en-US';
}

export function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatExactNumber(n: number, locale: Locale): string {
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 0 }).format(Math.round(n));
}

export function formatDecimal(n: number, locale: Locale, maxDigits = 1): string {
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  }).format(n);
}

export function formatCompactNumber(n: number, locale: Locale): string {
  if (!Number.isFinite(n) || n === 0) return '0';
  const abs = Math.abs(n);
  const tag = localeTag(locale);
  const fmt = (v: number, digits: number) =>
    new Intl.NumberFormat(tag, { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(v);

  if (abs >= 1e9) {
    const val = n / 1e9;
    const digits = Math.abs(val) >= 100 ? 0 : 1;
    return locale === 'tr' ? `${fmt(val, digits)} Mr` : `${fmt(val, digits)}B`;
  }
  if (abs >= 1e6) {
    const val = n / 1e6;
    const digits = Math.abs(val) >= 100 ? 0 : 1;
    return locale === 'tr' ? `${fmt(val, digits)} Mn` : `${fmt(val, digits)}M`;
  }
  if (abs >= 1e3) {
    const val = n / 1e3;
    const digits = Math.abs(val) >= 100 ? 1 : 1;
    return locale === 'tr' ? `${fmt(val, digits)} B` : `${fmt(val, digits)}K`;
  }
  return fmt(n, 0);
}

export function formatCurrency(
  usdAmount: number,
  currency: Currency,
  locale: Locale,
  fxRateEur = 0.92
): string {
  const sym = currency === 'EUR' ? '€' : '$';
  const amount = Math.max(0, Number(usdAmount) || 0) * (currency === 'EUR' ? fxRateEur : 1);
  const digits = amount > 0 && amount < 0.01 ? 4 : 2;
  const formatted = new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  }).format(amount);
  return `${sym}${formatted}`;
}

export function formatPercent(pct: number, locale: Locale, decimals = 1): string {
  if (!Number.isFinite(pct)) return locale === 'tr' ? '%0' : '0%';
  const rounded = Number(pct.toFixed(decimals));
  const numStr = new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(rounded);
  return locale === 'tr' ? `%${numStr}` : `${numStr}%`;
}

export function formatTimeHHMM(tsMs: number, locale: Locale): string {
  if (!tsMs) return '--:--';
  return new Intl.DateTimeFormat(localeTag(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(tsMs));
}

export function formatShortDate(dateKey: string, locale: Locale): string {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateKey;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Intl.DateTimeFormat(localeTag(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}
