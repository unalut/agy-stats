import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  buildActivityTooltipHtml,
  renderBrandMark,
  renderDailyActivityChart,
  renderFolderIcon,
  renderInfoIcon,
  renderModelFamilyIcon,
  renderTokenComposition,
} from './charts.ts';
import {
  ActivityMetric,
  BreakdownTab,
  Currency,
  escapeHtml,
  formatCompactNumber,
  formatCurrency,
  formatDecimal,
  formatExactNumber,
  formatPercent,
  formatTimeHHMM,
  I18N,
  Locale,
  ModelRow,
  Preferences,
  ProjectBreakdownRow,
  ProjectSortKey,
  RangeKey,
  StatsPayload,
} from './formatters.ts';

interface StatsTransport {
  mode: 'mcp' | 'preview';
  fetchStats(params: {
    range: RangeKey;
    startDate?: string;
    endDate?: string;
    project: string;
    forceRefresh?: boolean;
  }): Promise<StatsPayload>;
  savePreferences(patch: Partial<Preferences>): Promise<Preferences | null>;
}

const state: {
  stats: StatsPayload | null;
  loading: boolean;
  refreshing: boolean;
  error: string;
  range: RangeKey;
  customStart: string;
  customEnd: string;
  project: string;
  activityMetric: ActivityMetric;
  breakdownTab: BreakdownTab;
  projectSort: ProjectSortKey;
  preferences: Preferences;
  expandedModels: Set<string>;
  expandedProjects: Set<string>;
} = {
  stats: null,
  loading: true,
  refreshing: false,
  error: '',
  range: 'all',
  customStart: '',
  customEnd: '',
  project: 'all',
  activityMetric: 'steps',
  breakdownTab: 'tokens',
  projectSort: 'tokens',
  preferences: {
    currency: 'USD',
    locale: 'en',
  },
  expandedModels: new Set(),
  expandedProjects: new Set(),
};

let transport: StatsTransport;
let receivedInitialToolResult = false;
let requestCounter = 0;

function applyTheme(theme?: string) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = normalized;
  document.documentElement.style.colorScheme = normalized;
}

function isPreviewMode(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.has('preview')) return true;
  if (window.parent === window && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    return true;
  }
  return false;
}

function ingestStatsPayload(payload: StatsPayload) {
  state.stats = payload;
  state.loading = false;
  state.refreshing = false;
  state.error = '';
  state.range = payload.meta.range;
  state.project = payload.meta.project;
  if (!state.customStart) state.customStart = payload.meta.startDate;
  if (!state.customEnd) state.customEnd = payload.meta.endDate;
  if (payload.meta.preferences) {
    state.preferences = { ...state.preferences, ...payload.meta.preferences };
  }
  document.documentElement.lang = state.preferences.locale;
  render();
}

function extractStructuredContent(result: unknown): StatsPayload | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { structuredContent?: unknown };
  if (r.structuredContent && typeof r.structuredContent === 'object' && 'summary' in r.structuredContent) {
    return r.structuredContent as StatsPayload;
  }
  return null;
}

async function createPreviewTransport(): Promise<StatsTransport> {
  const params = new URLSearchParams(window.location.search);
  const forcedTheme = params.get('theme');
  if (forcedTheme === 'light' || forcedTheme === 'dark') {
    applyTheme(forcedTheme);
  } else {
    const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
    applyTheme(prefersLight ? 'light' : 'dark');
  }

  return {
    mode: 'preview',
    async fetchStats({ range, startDate, endDate, project, forceRefresh }) {
      const q = new URLSearchParams({ range, project });
      if (startDate) q.set('startDate', startDate);
      if (endDate) q.set('endDate', endDate);
      if (forceRefresh) q.set('force', '1');
      const res = await fetch(`/api/stats?${q.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as StatsPayload;
    },
    async savePreferences(patch) {
      const res = await fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { preferences?: Preferences };
      return json.preferences || null;
    },
  };
}

async function createMcpTransport(): Promise<StatsTransport> {
  const app = new App({ name: 'AGY Stats', version: '1.0.0' }, {});

  // Register ALL handlers BEFORE connect() so no host notification is missed.
  app.ontoolinput = ({ arguments: args }) => {
    const a = args as Record<string, unknown> | undefined;
    if (a && typeof a.range === 'string') {
      state.range = a.range as RangeKey;
    }
    if (a && typeof a.project === 'string') {
      state.project = a.project;
    }
    if (!state.stats) {
      state.loading = true;
      render();
    }
  };

  app.ontoolresult = (result) => {
    const payload = extractStructuredContent(result);
    if (payload) {
      receivedInitialToolResult = true;
      ingestStatsPayload(payload);
    }
  };

  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme);
      applyTheme(ctx.theme);
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
  };

  await app.connect();

  const ctx = app.getHostContext();
  if (ctx?.theme) {
    applyDocumentTheme(ctx.theme);
    applyTheme(ctx.theme);
  }
  if (ctx?.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }

  return {
    mode: 'mcp',
    async fetchStats({ range, startDate, endDate, project, forceRefresh }) {
      const args: Record<string, unknown> = { range, project };
      if (startDate) args.startDate = startDate;
      if (endDate) args.endDate = endDate;
      if (forceRefresh) args.forceRefresh = true;
      const result = await app.callServerTool({
        name: 'get_statistics',
        arguments: args,
      });
      const payload = extractStructuredContent(result);
      if (!payload) {
        throw new Error('Missing structuredContent from get_statistics');
      }
      return payload;
    },
    async savePreferences(patch) {
      try {
        const result = await app.callServerTool({
          name: 'save_preferences',
          arguments: patch as Record<string, unknown>,
        });
        const sc = (result as { structuredContent?: { preferences?: Preferences } })?.structuredContent;
        return sc?.preferences || null;
      } catch {
        return null;
      }
    },
  };
}

async function loadStats(forceRefresh = false) {
  const token = ++requestCounter;
  if (state.stats) {
    state.refreshing = true;
  } else {
    state.loading = true;
  }
  state.error = '';
  render();

  try {
    const payload = await transport.fetchStats({
      range: state.range,
      startDate: state.range === 'custom' ? state.customStart : undefined,
      endDate: state.range === 'custom' ? state.customEnd : undefined,
      project: state.project,
      forceRefresh,
    });
    if (token !== requestCounter) return;
    ingestStatsPayload(payload);
  } catch (err) {
    if (token !== requestCounter) return;
    state.loading = false;
    state.refreshing = false;
    state.error = err instanceof Error ? err.message : String(err);
    render();
  }
}

function updatePreference(patch: Partial<Preferences>) {
  state.preferences = { ...state.preferences, ...patch };
  document.documentElement.lang = state.preferences.locale;
  render();
  void transport.savePreferences(patch);
}

function sortModels(models: ModelRow[], sortBy: 'tokens' | 'cost'): ModelRow[] {
  const copy = [...models];
  if (sortBy === 'cost') {
    copy.sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);
  } else {
    copy.sort((a, b) => b.totalTokens - a.totalTokens || b.steps - a.steps);
  }
  return copy;
}

function getModelPrimaryValue(m: ModelRow, sortBy: 'tokens' | 'cost'): number {
  return sortBy === 'cost' ? m.costUsd : m.totalTokens;
}

function renderModelsSection(stats: StatsPayload): string {
  const { locale, currency } = state.preferences;
  const t = I18N[locale];
  const sortBy: 'tokens' | 'cost' = state.breakdownTab === 'cost' ? 'cost' : 'tokens';
  const sorted = sortModels(stats.models, sortBy);
  const maxVal = sorted.reduce((acc, m) => Math.max(acc, getModelPrimaryValue(m, sortBy)), 0);

  if (sorted.length === 0) {
    return `<div class="chart-empty">${escapeHtml(t.noModels)}</div>`;
  }

  return `
    <div class="models-list">
      ${sorted
        .map((m) => {
          const val = getModelPrimaryValue(m, sortBy);
          const pct = maxVal > 0 ? Math.max(1.5, (val / maxVal) * 100) : 0;
          const isOpen = state.expandedModels.has(m.key);
          const costStr = formatCurrency(m.costUsd, currency, locale, stats.meta.fxRateEur);
          const metricStr =
            sortBy === 'cost'
              ? `<strong>${escapeHtml(costStr)}</strong> · ${escapeHtml(formatCompactNumber(m.totalTokens, locale))}`
              : `<strong>${escapeHtml(formatCompactNumber(m.totalTokens, locale))}</strong> · ${escapeHtml(costStr)}`;

          const tpsText = m.avgStreamingTps !== null ? `${formatDecimal(m.avgStreamingTps, locale, 1)} t/s` : '—';
          const ttftText = m.medianTtftSec !== null ? `${formatDecimal(m.medianTtftSec, locale, 2)}s` : '—';

          return `
            <details class="model-details" data-model-key="${escapeHtml(m.key)}" ${isOpen ? 'open' : ''}>
              <summary class="model-summary">
                <div class="model-top-row">
                  <div class="model-ident">
                    ${renderModelFamilyIcon(m.family, m.baseName)}
                    <span class="model-name">${escapeHtml(m.baseName)}</span>
                    ${m.effort ? `<span class="model-meta-tag">${escapeHtml(m.effort)}</span>` : ''}
                    <span class="model-provider">${escapeHtml(m.providerLabel)}</span>
                  </div>
                  <div class="model-metrics">${metricStr}</div>
                </div>
                <div class="model-track" aria-hidden="true">
                  <div class="model-fill" style="width: ${pct.toFixed(2)}%"></div>
                </div>
              </summary>
              <div class="model-drawer">
                <div class="model-drawer-grid">
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.input)}</span>
                    <strong>${escapeHtml(formatCompactNumber(m.inputTokens, locale))}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.output)}</span>
                    <strong>${escapeHtml(formatCompactNumber(m.outputTokens, locale))}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.reasoning)}</span>
                    <strong>${escapeHtml(formatCompactNumber(m.reasoningTokens, locale))}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.cacheReads)}</span>
                    <strong>${escapeHtml(formatCompactNumber(m.cacheReadTokens, locale))}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.cacheHitRate)}</span>
                    <strong>${escapeHtml(formatPercent(m.cacheHitRatePct, locale))}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.steps)}</span>
                    <strong>${escapeHtml(formatExactNumber(m.steps, locale))}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.avgTps)}</span>
                    <strong>${escapeHtml(tpsText)}</strong>
                  </div>
                  <div class="drawer-stat">
                    <span>${escapeHtml(t.medianTtft)}</span>
                    <strong>${escapeHtml(ttftText)}</strong>
                  </div>
                </div>
              </div>
            </details>
          `;
        })
        .join('')}
    </div>
  `;
}

function sortProjects(rows: ProjectBreakdownRow[], sortBy: ProjectSortKey): ProjectBreakdownRow[] {
  const copy = [...rows];
  if (sortBy === 'cost') {
    copy.sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens || a.name.localeCompare(b.name));
  } else {
    copy.sort((a, b) => b.totalTokens - a.totalTokens || b.costUsd - a.costUsd || a.name.localeCompare(b.name));
  }
  return copy;
}

function renderProjectsSection(stats: StatsPayload): string {
  const { locale, currency } = state.preferences;
  const t = I18N[locale];
  const rawRows = stats.projectBreakdown || [];
  const sorted = sortProjects(rawRows, state.projectSort);
  const deletedCount = sorted.filter((p) => p.existsOnDisk === false).length;

  const subbar = `
    <div class="projects-subbar">
      <div class="projects-subbar-left">
        <span>${escapeHtml(formatExactNumber(sorted.length, locale))} ${escapeHtml(t.projectCount)}</span>
        ${
          deletedCount > 0
            ? `<span class="subbar-sep">·</span><span>${escapeHtml(formatExactNumber(deletedCount, locale))} ${escapeHtml(t.deletedBadge)}</span>`
            : ''
        }
        ${
          state.project !== 'all'
            ? `<span class="subbar-sep">·</span><button type="button" class="link-btn" data-action="clear-project-filter">${escapeHtml(t.clearProjectFilter)}</button>`
            : ''
        }
      </div>
      <div class="projects-subbar-right">
        <span class="subbar-sort-label">${escapeHtml(t.sortBy)}:</span>
        <div class="segmented compact" role="group" aria-label="Sort projects by">
          <button type="button" class="seg-btn" data-project-sort="tokens" aria-pressed="${state.projectSort === 'tokens'}">${escapeHtml(t.sortTokens)}</button>
          <button type="button" class="seg-btn" data-project-sort="cost" aria-pressed="${state.projectSort === 'cost'}">${escapeHtml(t.sortCost)}</button>
        </div>
      </div>
    </div>
  `;

  if (sorted.length === 0) {
    return `${subbar}<div class="chart-empty">${escapeHtml(t.noProjects)}</div>`;
  }

  const maxVal = sorted.reduce(
    (acc, p) => Math.max(acc, state.projectSort === 'cost' ? p.costUsd : p.totalTokens),
    0
  );

  const listHtml = sorted
    .map((p, idx) => {
      const isUnassigned = p.key === '__unassigned__';
      const displayName = isUnassigned ? t.unassignedProject : p.name;
      const val = state.projectSort === 'cost' ? p.costUsd : p.totalTokens;
      const pct = maxVal > 0 && val > 0 ? Math.max(1.5, (val / maxVal) * 100) : 0;
      const dotClass = idx < 5 ? `proj-dot-${idx}` : 'proj-dot-muted';
      const fillClass = idx < 5 ? `proj-fill-${idx}` : 'proj-fill-muted';
      const isOpen = state.expandedProjects.has(p.key);
      const costStr = formatCurrency(p.costUsd, currency, locale, stats.meta.fxRateEur);
      const tokStr = `${formatCompactNumber(p.totalTokens, locale)} ${t.tokensUnit}`;
      const isFilteredHere = state.project === p.key;

      const sessionDisplay =
        p.subagents > 0
          ? `${formatExactNumber(p.sessions, locale)} (+${formatExactNumber(p.subagents, locale)})`
          : formatExactNumber(p.sessions, locale);

      const topModelsHtml =
        p.topModels && p.topModels.length > 0
          ? `
            <div class="project-top-models">
              <span class="project-top-label">${escapeHtml(t.topModels)}:</span>
              <div class="project-top-pills">
                ${p.topModels
                  .map(
                    (tm) =>
                      `<span class="project-model-pill">${escapeHtml(tm.label)} · ${escapeHtml(formatCompactNumber(tm.totalTokens, locale))}</span>`
                  )
                  .join('')}
              </div>
            </div>
          `
          : '';

      return `
        <details class="model-details project-details" data-project-key="${escapeHtml(p.key)}" ${isOpen ? 'open' : ''}>
          <summary class="model-summary">
            <div class="model-top-row">
              <div class="model-ident">
                <span class="proj-dot ${dotClass}" aria-hidden="true"></span>
                ${renderFolderIcon(isUnassigned)}
                <span class="model-name">${escapeHtml(displayName)}</span>
                ${p.existsOnDisk === false ? `<span class="deleted-tag">${escapeHtml(t.deletedBadge)}</span>` : ''}
              </div>
              <div class="model-metrics project-metrics">
                <span><strong>${escapeHtml(tokStr)}</strong> · ${escapeHtml(costStr)}</span>
                ${renderInfoIcon()}
              </div>
            </div>
            <div class="model-track" aria-hidden="true">
              <div class="model-fill ${fillClass}" style="width: ${pct.toFixed(2)}%"></div>
            </div>
          </summary>
          <div class="model-drawer project-drawer">
            ${
              p.path
                ? `
                  <div class="project-path-row">
                    <code>${escapeHtml(p.path)}</code>
                    ${p.existsOnDisk === false ? `<span class="deleted-note">${escapeHtml(t.deletedFolderNote)}</span>` : ''}
                  </div>
                `
                : ''
            }
            <div class="model-drawer-grid">
              <div class="drawer-stat">
                <span>${escapeHtml(t.sessions)}</span>
                <strong>${escapeHtml(sessionDisplay)}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.prompts)}</span>
                <strong>${escapeHtml(formatExactNumber(p.prompts, locale))}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.steps)}</span>
                <strong>${escapeHtml(formatExactNumber(p.steps, locale))}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.cacheHitRate)}</span>
                <strong>${escapeHtml(formatPercent(p.cacheHitRatePct, locale))}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.input)}</span>
                <strong>${escapeHtml(formatCompactNumber(p.inputTokens, locale))}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.output)}</span>
                <strong>${escapeHtml(formatCompactNumber(p.outputTokens, locale))}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.reasoning)}</span>
                <strong>${escapeHtml(formatCompactNumber(p.reasoningTokens, locale))}</strong>
              </div>
              <div class="drawer-stat">
                <span>${escapeHtml(t.cacheReads)}</span>
                <strong>${escapeHtml(formatCompactNumber(p.cacheReadTokens, locale))}</strong>
              </div>
            </div>
            ${topModelsHtml}
            <div class="project-drawer-actions">
              <button type="button" class="project-action-btn" data-filter-project="${escapeHtml(p.key)}">
                ${escapeHtml(isFilteredHere ? t.clearProjectFilter : t.filterProject)}
              </button>
            </div>
          </div>
        </details>
      `;
    })
    .join('');

  return `${subbar}<div class="models-list">${listHtml}</div>`;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;
  const { locale, currency } = state.preferences;
  const t = I18N[locale];

  if (state.loading && !state.stats) {
    root.innerHTML = `<div class="loading-shell">${escapeHtml(t.loading)}</div>`;
    return;
  }

  if (state.error && !state.stats) {
    root.innerHTML = `
      <div class="error-shell">
        <div>${escapeHtml(t.errorLoad)}</div>
        <div style="margin-top:6px;font-size:11.5px;opacity:0.75">${escapeHtml(state.error)}</div>
        <button type="button" data-action="retry">${escapeHtml(t.retry)}</button>
      </div>
    `;
    bindEvents(root);
    return;
  }

  const stats = state.stats;
  if (!stats) return;

  const s = stats.summary;
  const e = stats.efficiency;
  const fx = stats.meta.fxRateEur;

  const tokenSub = `${t.input} ${formatCompactNumber(s.tokens.input, locale)} · ${t.output} ${formatCompactNumber(s.tokens.output, locale)} · ${t.cache} ${formatCompactNumber(s.tokens.cacheRead, locale)}`;

  const activitySubtitle =
    stats.activity.granularity === 'hourly'
      ? state.activityMetric === 'tokens'
        ? t.hourlyTokens
        : t.hourlyModelSteps
      : state.activityMetric === 'tokens'
        ? t.dailyTokens
        : t.dailyModelSteps;

  const rangeKeys: RangeKey[] = ['today', '7d', '30d', '90d', 'all', 'custom'];

  const projectOptions = [
    `<option value="all" ${state.project === 'all' ? 'selected' : ''}>${escapeHtml(t.allProjects)}</option>`,
    ...stats.projects.map((p) => {
      const label = p.key === '__unassigned__' ? t.unassignedProject : p.name;
      return `<option value="${escapeHtml(p.key)}" ${state.project === p.key ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    }),
  ].join('');

  root.innerHTML = `
    <header class="page-header">
      <div class="page-title-group">
        ${renderBrandMark()}
        <h1 class="page-title">${escapeHtml(t.title)}</h1>
      </div>
      <div class="header-prefs">
        <div class="segmented compact" role="group" aria-label="Currency">
          <button type="button" class="seg-btn" data-currency="USD" aria-pressed="${currency === 'USD'}">$</button>
          <button type="button" class="seg-btn" data-currency="EUR" aria-pressed="${currency === 'EUR'}">€</button>
        </div>
        <div class="segmented compact" role="group" aria-label="Language">
          <button type="button" class="seg-btn" data-locale="en" aria-pressed="${locale === 'en'}">EN</button>
          <button type="button" class="seg-btn" data-locale="tr" aria-pressed="${locale === 'tr'}">TR</button>
        </div>
      </div>
    </header>

    <div class="toolbar">
      <div class="toolbar-left">
        <div class="segmented" role="group" aria-label="Date range">
          ${rangeKeys
            .map(
              (rk) =>
                `<button type="button" class="seg-btn" data-range="${rk}" aria-pressed="${state.range === rk}">${escapeHtml(t.ranges[rk])}</button>`
            )
            .join('')}
        </div>
        <div class="project-select-wrap">
          <select class="project-select" data-project-select aria-label="${escapeHtml(t.allProjects)}">
            ${projectOptions}
          </select>
          <svg class="project-chevron" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3 4.5L6 7.5L9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>

      <div class="toolbar-right">
        <span class="updated-text">${escapeHtml(t.updated)}: ${escapeHtml(formatTimeHHMM(stats.meta.generatedAtMs, locale))}</span>
        <button type="button" class="icon-btn ${state.refreshing ? 'spinning' : ''}" data-action="refresh" title="${escapeHtml(t.refresh)}" aria-label="${escapeHtml(t.refresh)}">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>
    </div>

    ${
      state.range === 'custom'
        ? `
          <form class="custom-range-bar" data-custom-form>
            <label>
              <span>${escapeHtml(t.from)}</span>
              <input type="date" name="startDate" value="${escapeHtml(state.customStart || stats.meta.startDate)}" required />
            </label>
            <label>
              <span>${escapeHtml(t.to)}</span>
              <input type="date" name="endDate" value="${escapeHtml(state.customEnd || stats.meta.endDate)}" required />
            </label>
            <button type="submit" class="apply-btn">${escapeHtml(t.apply)}</button>
          </form>
        `
        : ''
    }

    <section class="kpi-grid" aria-label="Summary">
      <article class="kpi-card">
        <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.sessions)}</span></div>
        <div class="kpi-value">${escapeHtml(formatExactNumber(s.sessions, locale))}</div>
        <div class="kpi-sub">${escapeHtml(t.subagents)}: ${escapeHtml(formatExactNumber(s.subagents, locale))}</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.prompts)}</span></div>
        <div class="kpi-value">${escapeHtml(formatExactNumber(s.prompts, locale))}</div>
        <div class="kpi-sub">${escapeHtml(t.steps)}: ${escapeHtml(formatExactNumber(s.steps, locale))}</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.tokens)}</span></div>
        <div class="kpi-value">${escapeHtml(formatCompactNumber(s.tokens.total, locale))}</div>
        <div class="kpi-sub" title="${escapeHtml(tokenSub)}">${escapeHtml(tokenSub)}</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-head">
          <span class="kpi-label">${escapeHtml(t.cost)}</span>
          <span class="kpi-badge">${escapeHtml(t.apiEstBadge)}</span>
        </div>
        <div class="kpi-value">${escapeHtml(formatCurrency(s.apiCostUsd, currency, locale, fx))}</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.activeDays)}</span></div>
        <div class="kpi-value">${escapeHtml(formatExactNumber(s.activeDays, locale))}</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.longestStreak)}</span></div>
        <div class="kpi-value">${escapeHtml(formatExactNumber(s.longestStreakDays, locale))}</div>
        ${
          s.currentStreakDays > 0
            ? `<div class="kpi-sub">${escapeHtml(t.currentStreak)}: ${escapeHtml(formatExactNumber(s.currentStreakDays, locale))}</div>`
            : ''
        }
      </article>
    </section>

    <section class="stats-section" aria-labelledby="heading-activity">
      <div class="section-header">
        <div>
          <h2 id="heading-activity" class="section-title">${escapeHtml(t.dailyActivity)}</h2>
          <p class="section-subtitle">${escapeHtml(activitySubtitle)}</p>
        </div>
        <div class="segmented" role="group" aria-label="Activity metric">
          <button type="button" class="seg-btn" data-activity-metric="steps" aria-pressed="${state.activityMetric === 'steps'}">${escapeHtml(t.steps)}</button>
          <button type="button" class="seg-btn" data-activity-metric="tokens" aria-pressed="${state.activityMetric === 'tokens'}">${escapeHtml(t.tokens)}</button>
        </div>
      </div>
      <div class="panel-card">
        ${renderDailyActivityChart({
          buckets: stats.activity.buckets,
          granularity: stats.activity.granularity,
          metric: state.activityMetric,
          locale,
          currency,
          fxRateEur: fx,
        })}
      </div>
    </section>

    <section class="stats-section" aria-labelledby="heading-composition">
      <div class="section-header">
        <h2 id="heading-composition" class="section-title">${escapeHtml(t.tokenComposition)}</h2>
      </div>
      <div class="panel-card">
        ${renderTokenComposition(stats.tokenComposition, locale)}
      </div>
    </section>

    <section class="stats-section" aria-labelledby="heading-efficiency">
      <div class="section-header">
        <h2 id="heading-efficiency" class="section-title">${escapeHtml(t.efficiency)}</h2>
      </div>
      <div class="kpi-grid">
        <article class="kpi-card">
          <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.cacheHitRate)}</span></div>
          <div class="kpi-value">${escapeHtml(formatPercent(e.cacheHitRatePct, locale))}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.costPerSession)}</span></div>
          <div class="kpi-value">${escapeHtml(formatCurrency(e.costPerSessionUsd, currency, locale, fx))}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.costPerMillionTokens)}</span></div>
          <div class="kpi-value">${escapeHtml(formatCurrency(e.costPerMillionTokensUsd, currency, locale, fx))}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.tokensPerSession)}</span></div>
          <div class="kpi-value">${escapeHtml(formatCompactNumber(e.tokensPerSession, locale))}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.stepsPerSession)}</span></div>
          <div class="kpi-value">${escapeHtml(formatDecimal(e.stepsPerSession, locale, 1))}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-head"><span class="kpi-label">${escapeHtml(t.reasoningShare)}</span></div>
          <div class="kpi-value">${escapeHtml(formatPercent(e.reasoningSharePct, locale, 0))}</div>
        </article>
      </div>
    </section>

    <section class="stats-section" aria-labelledby="heading-models">
      <div class="section-header">
        <h2 id="heading-models" class="section-title">${escapeHtml(state.breakdownTab === 'project' ? t.projectsHeading : t.models)}</h2>
        <div class="segmented" role="group" aria-label="Breakdown view">
          <button type="button" class="seg-btn" data-breakdown-tab="tokens" aria-pressed="${state.breakdownTab === 'tokens'}">${escapeHtml(t.sortTokens)}</button>
          <button type="button" class="seg-btn" data-breakdown-tab="cost" aria-pressed="${state.breakdownTab === 'cost'}">${escapeHtml(t.sortCost)}</button>
          <button type="button" class="seg-btn" data-breakdown-tab="project" aria-pressed="${state.breakdownTab === 'project'}">${escapeHtml(t.tabProject)}</button>
        </div>
      </div>
      ${state.breakdownTab === 'project' ? renderProjectsSection(stats) : renderModelsSection(stats)}
    </section>

    <footer class="stats-footer">
      <div class="stats-footer-row">
        <span>${escapeHtml(t.footerApi)}${stats.meta.pricingUpdatedAt ? ` · ${escapeHtml(t.pricesLabel)}: ${escapeHtml(stats.meta.pricingUpdatedAt)}` : ''}${currency === 'EUR' ? ` · ${escapeHtml(t.fxNote)}` : ''}</span>
        <span>${escapeHtml(formatExactNumber(Math.max(0, stats.meta.totalConversationsScanned - (stats.meta.archivedDeletedConversations || 0)), locale))} DBs${(stats.meta.archivedDeletedConversations || 0) > 0 ? ` + ${escapeHtml(formatExactNumber(stats.meta.archivedDeletedConversations || 0, locale))} ${escapeHtml(t.archivedLabel)}` : ''} · ${escapeHtml(String(stats.meta.scanDurationMs))}ms</span>
      </div>
      <p class="stats-footer-note">${escapeHtml(t.footerCostDisclaimer)}</p>
    </footer>
  `;

  bindEvents(root);
}

function positionTooltip(tooltip: HTMLElement, container: HTMLElement, anchorX: number, anchorY: number) {
  tooltip.hidden = false;
  const cRect = container.getBoundingClientRect();
  const tRect = tooltip.getBoundingClientRect();
  const margin = 8;

  let left = anchorX - tRect.width / 2;
  if (left < margin) left = margin;
  if (left + tRect.width > cRect.width - margin) {
    left = Math.max(margin, cRect.width - tRect.width - margin);
  }

  let top = anchorY - tRect.height - 10;
  if (top < 4) {
    top = Math.min(cRect.height - tRect.height - 4, anchorY + 14);
  }

  tooltip.style.left = `${Math.round(left)}px`;
  tooltip.style.top = `${Math.round(Math.max(4, top))}px`;
}

function bindEvents(root: HTMLElement) {
  root.querySelector('[data-action="retry"]')?.addEventListener('click', () => {
    void loadStats(true);
  });

  root.querySelector('[data-action="refresh"]')?.addEventListener('click', () => {
    void loadStats(true);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.range as RangeKey;
      if (!next || next === state.range) return;
      state.range = next;
      if (next === 'custom') {
        if (!state.customStart && state.stats) state.customStart = state.stats.meta.startDate;
        if (!state.customEnd && state.stats) state.customEnd = state.stats.meta.endDate;
        render();
        return;
      }
      void loadStats(false);
    });
  });

  root.querySelector<HTMLFormElement>('[data-custom-form]')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget as HTMLFormElement;
    const fd = new FormData(form);
    state.customStart = String(fd.get('startDate') || '');
    state.customEnd = String(fd.get('endDate') || '');
    void loadStats(false);
  });

  root.querySelector<HTMLSelectElement>('[data-project-select]')?.addEventListener('change', (ev) => {
    state.project = (ev.currentTarget as HTMLSelectElement).value || 'all';
    void loadStats(false);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-activity-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.activityMetric as ActivityMetric;
      if (m && m !== state.activityMetric) {
        state.activityMetric = m;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-breakdown-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.breakdownTab as BreakdownTab;
      if (tab && tab !== state.breakdownTab) {
        state.breakdownTab = tab;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-project-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.projectSort as ProjectSortKey;
      if (s && s !== state.projectSort) {
        state.projectSort = s;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-filter-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.filterProject || '';
      if (!key) return;
      state.project = state.project === key ? 'all' : key;
      void loadStats(false);
    });
  });

  root.querySelector('[data-action="clear-project-filter"]')?.addEventListener('click', () => {
    state.project = 'all';
    void loadStats(false);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-currency]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = btn.dataset.currency as Currency;
      if (cur && cur !== state.preferences.currency) {
        updatePreference({ currency: cur });
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-locale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const loc = btn.dataset.locale as Locale;
      if (loc && loc !== state.preferences.locale) {
        updatePreference({ locale: loc });
      }
    });
  });

  root.querySelectorAll<HTMLDetailsElement>('.model-details[data-model-key]').forEach((details) => {
    details.addEventListener('toggle', () => {
      const key = details.dataset.modelKey || '';
      if (!key) return;
      if (details.open) state.expandedModels.add(key);
      else state.expandedModels.delete(key);
    });
  });

  root.querySelectorAll<HTMLDetailsElement>('.project-details[data-project-key]').forEach((details) => {
    details.addEventListener('toggle', () => {
      const key = details.dataset.projectKey || '';
      if (!key) return;
      if (details.open) state.expandedProjects.add(key);
      else state.expandedProjects.delete(key);
    });
  });

  // Daily activity chart hover/focus tooltips
  const chartWrap = root.querySelector<HTMLElement>('[data-activity-chart]');
  const activityTooltip = root.querySelector<HTMLElement>('[data-activity-tooltip]');
  if (chartWrap && activityTooltip && state.stats) {
    const stats = state.stats;
    const showBucket = (el: Element) => {
      const idx = Number((el as HTMLElement).dataset.bucketIndex);
      const bucket = stats.activity.buckets[idx];
      if (!bucket) return;
      activityTooltip.innerHTML = buildActivityTooltipHtml({
        bucket,
        granularity: stats.activity.granularity,
        locale: state.preferences.locale,
        currency: state.preferences.currency,
        fxRateEur: stats.meta.fxRateEur,
      });
      const cRect = chartWrap.getBoundingClientRect();
      const bRect = el.getBoundingClientRect();
      const anchorX = bRect.left - cRect.left + bRect.width / 2;
      const anchorY = Math.max(18, bRect.top - cRect.top + 36);
      positionTooltip(activityTooltip, chartWrap, anchorX, anchorY);
    };

    chartWrap.querySelectorAll('.chart-bar-group').forEach((grp) => {
      grp.addEventListener('mouseenter', () => showBucket(grp));
      grp.addEventListener('focus', () => showBucket(grp));
      grp.addEventListener('blur', () => {
        activityTooltip.hidden = true;
      });
    });
    chartWrap.addEventListener('mouseleave', () => {
      activityTooltip.hidden = true;
    });
  }

  // Token composition hover/focus tooltips
  const compWrap = root.querySelector<HTMLElement>('[data-comp-wrap]');
  const compTooltip = root.querySelector<HTMLElement>('[data-comp-tooltip]');
  if (compWrap && compTooltip && state.stats) {
    const t = I18N[state.preferences.locale];
    const labelMap: Record<string, string> = {
      input: t.input,
      output: t.outputReasoning,
      cacheRead: t.cacheReads,
      cacheWrite: t.cacheWrites,
    };
    const showSeg = (el: HTMLElement) => {
      const key = el.dataset.compKey;
      const seg = state.stats?.tokenComposition.find((s) => s.key === key);
      if (!seg) return;
      compTooltip.innerHTML = `
        <div class="tooltip-title">${escapeHtml(labelMap[seg.key] || seg.key)}</div>
        <div class="tooltip-grid">
          <span>${escapeHtml(t.tokens)}</span><strong>${escapeHtml(formatExactNumber(seg.tokens, state.preferences.locale))}</strong>
          <span>%</span><strong>${escapeHtml(formatPercent(seg.pct, state.preferences.locale))}</strong>
        </div>
      `;
      const cRect = compWrap.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      positionTooltip(compTooltip, compWrap, eRect.left - cRect.left + eRect.width / 2, eRect.top - cRect.top);
    };

    compWrap.querySelectorAll<HTMLElement>('.comp-seg[data-comp-key]').forEach((segEl) => {
      segEl.addEventListener('mouseenter', () => showSeg(segEl));
      segEl.addEventListener('focus', () => showSeg(segEl));
      segEl.addEventListener('blur', () => {
        compTooltip.hidden = true;
      });
    });
    compWrap.addEventListener('mouseleave', () => {
      compTooltip.hidden = true;
    });
  }
}

async function boot() {
  render();
  if (isPreviewMode()) {
    transport = await createPreviewTransport();
    await loadStats(false);
    return;
  }

  transport = await createMcpTransport();
  // If host does not push initial ontoolresult shortly after connect, request via app-only tool.
  window.setTimeout(() => {
    if (!receivedInitialToolResult && !state.stats) {
      void loadStats(false);
    }
  }, 400);
}

void boot();
