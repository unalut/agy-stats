import {
  ActivityBucket,
  ActivityMetric,
  Currency,
  escapeHtml,
  formatCompactNumber,
  formatCurrency,
  formatExactNumber,
  formatPercent,
  formatShortDate,
  I18N,
  Locale,
  TokenSegment,
} from './formatters.ts';

function niceMaxAndStep(rawMax: number, targetSteps = 5): { max: number; ticks: number[] } {
  if (!Number.isFinite(rawMax) || rawMax <= 0) {
    return { max: 5, ticks: [0, 1, 2, 3, 4, 5] };
  }
  const roughStep = rawMax / targetSteps;
  const pow10 = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / pow10;
  let niceNorm = 1;
  if (norm <= 1) niceNorm = 1;
  else if (norm <= 2) niceNorm = 2;
  else if (norm <= 2.5) niceNorm = 2.5;
  else if (norm <= 5) niceNorm = 5;
  else niceNorm = 10;

  const step = niceNorm * pow10;
  const max = Math.ceil(rawMax / step) * step;
  const ticks: number[] = [];
  const count = Math.max(1, Math.round(max / step));
  for (let i = 0; i <= count; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
  }
  return { max, ticks };
}

export function renderDailyActivityChart(params: {
  buckets: ActivityBucket[];
  granularity: 'daily' | 'hourly';
  metric: ActivityMetric;
  locale: Locale;
  currency: Currency;
  fxRateEur: number;
}): string {
  const { buckets, granularity, metric, locale } = params;
  const t = I18N[locale];

  const values = buckets.map((b) => (metric === 'tokens' ? b.totalTokens : b.steps));
  const rawMax = values.reduce((m, v) => (v > m ? v : m), 0);

  if (buckets.length === 0 || rawMax === 0) {
    return `<div class="chart-empty">${escapeHtml(t.noActivity)}</div>`;
  }

  const { max, ticks } = niceMaxAndStep(rawMax, 5);
  const svgW = 860;
  const svgH = 204;
  const padL = 56;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const gridLines = ticks
    .map((tickVal) => {
      const ratio = tickVal / max;
      const y = padT + plotH - ratio * plotH;
      const label = metric === 'tokens' ? formatCompactNumber(tickVal, locale) : formatExactNumber(tickVal, locale);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${svgW - padR}" y2="${y.toFixed(1)}" class="chart-grid-line" />
        <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${escapeHtml(label)}</text>
      `;
    })
    .join('');

  const n = buckets.length;
  const slotW = plotW / n;
  const gap = n > 60 ? 1 : n > 24 ? 2 : 4;
  const barW = Math.max(2, slotW - gap);

  const bars = buckets
    .map((b, idx) => {
      const val = values[idx];
      const h = val > 0 ? Math.max(2.5, (val / max) * plotH) : 0;
      const x = padL + idx * slotW + (slotW - barW) / 2;
      const y = padT + plotH - h;
      const hitX = padL + idx * slotW;
      const displayLabel = granularity === 'hourly' ? `${formatShortDate(b.dateKey, locale)} · ${b.label}` : formatShortDate(b.dateKey, locale);
      const aria = `${displayLabel}: ${formatExactNumber(b.steps, locale)} ${t.steps.toLowerCase()}, ${formatCompactNumber(b.totalTokens, locale)} ${t.tokens.toLowerCase()}`;
      return `
        <g class="chart-bar-group" data-bucket-index="${idx}" tabindex="0" role="button" aria-label="${escapeHtml(aria)}">
          <rect x="${hitX.toFixed(2)}" y="${padT}" width="${slotW.toFixed(2)}" height="${plotH}" class="chart-hit-area" />
          ${
            h > 0
              ? `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(2.5, barW / 2).toFixed(1)}" class="chart-bar" />`
              : `<rect x="${x.toFixed(2)}" y="${(padT + plotH - 1).toFixed(2)}" width="${barW.toFixed(2)}" height="1" class="chart-bar-zero" />`
          }
        </g>
      `;
    })
    .join('');

  const startLabel =
    granularity === 'hourly'
      ? buckets[0]?.label || '00:00'
      : formatShortDate(buckets[0]?.dateKey || '', locale);
  const endLabel =
    granularity === 'hourly'
      ? buckets[buckets.length - 1]?.label || '23:00'
      : formatShortDate(buckets[buckets.length - 1]?.dateKey || '', locale);

  return `
    <div class="activity-chart-wrap" data-activity-chart>
      <svg class="activity-svg" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(t.dailyActivity)}">
        <defs>
          <linearGradient id="agyBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--bar-grad-top)"/>
            <stop offset="100%" stop-color="var(--bar-grad-bottom)"/>
          </linearGradient>
          <linearGradient id="agyBarGradHover" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--bar-hover-top)"/>
            <stop offset="100%" stop-color="var(--bar-hover-bottom)"/>
          </linearGradient>
        </defs>
        ${gridLines}
        ${bars}
        <text x="${padL}" y="${svgH - 6}" text-anchor="start" class="chart-axis-text">${escapeHtml(startLabel)}</text>
        <text x="${svgW - padR}" y="${svgH - 6}" text-anchor="end" class="chart-axis-text">${escapeHtml(endLabel)}</text>
      </svg>
      <div class="chart-tooltip" data-activity-tooltip hidden></div>
    </div>
  `;
}

export function buildActivityTooltipHtml(params: {
  bucket: ActivityBucket;
  granularity: 'daily' | 'hourly';
  locale: Locale;
  currency: Currency;
  fxRateEur: number;
}): string {
  const { bucket, granularity, locale, currency, fxRateEur } = params;
  const t = I18N[locale];
  const heading =
    granularity === 'hourly'
      ? `${formatShortDate(bucket.dateKey, locale)} · ${bucket.label}`
      : formatShortDate(bucket.dateKey, locale);

  return `
    <div class="tooltip-title">${escapeHtml(heading)}</div>
    <div class="tooltip-grid">
      <span>${escapeHtml(t.steps)}</span><strong>${escapeHtml(formatExactNumber(bucket.steps, locale))}</strong>
      <span>${escapeHtml(t.prompts)}</span><strong>${escapeHtml(formatExactNumber(bucket.prompts, locale))}</strong>
      <span>${escapeHtml(t.sessions)}</span><strong>${escapeHtml(formatExactNumber(bucket.sessions, locale))}</strong>
      <span>${escapeHtml(t.tokens)}</span><strong>${escapeHtml(formatCompactNumber(bucket.totalTokens, locale))}</strong>
      <span>${escapeHtml(t.input)} / ${escapeHtml(t.output)}</span><strong>${escapeHtml(formatCompactNumber(bucket.inputTokens, locale))} / ${escapeHtml(formatCompactNumber(bucket.outputTokens, locale))}</strong>
      <span>${escapeHtml(t.cacheReads)}</span><strong>${escapeHtml(formatCompactNumber(bucket.cacheReadTokens, locale))}</strong>
      <span>${escapeHtml(t.cost)}</span><strong>${escapeHtml(formatCurrency(bucket.costUsd, currency, locale, fxRateEur))}</strong>
    </div>
  `;
}

export function renderTokenComposition(segments: TokenSegment[], locale: Locale): string {
  const t = I18N[locale];
  const labelMap: Record<TokenSegment['key'], string> = {
    input: t.input,
    output: t.outputReasoning,
    cacheRead: t.cacheReads,
    cacheWrite: t.cacheWrites,
  };
  const colorClassMap: Record<TokenSegment['key'], string> = {
    input: 'seg-input',
    output: 'seg-output',
    cacheRead: 'seg-cache-read',
    cacheWrite: 'seg-cache-write',
  };

  const totalTokens = segments.reduce((acc, s) => acc + s.tokens, 0);

  const barHtml =
    totalTokens > 0
      ? segments
          .filter((s) => s.tokens > 0)
          .map((s) => {
            const widthPct = Math.max(0.5, (s.tokens / totalTokens) * 100);
            const label = labelMap[s.key];
            const aria = `${label}: ${formatExactNumber(s.tokens, locale)} (${formatPercent(s.pct, locale)})`;
            return `<div class="comp-seg ${colorClassMap[s.key]}" style="width: ${widthPct.toFixed(3)}%" data-comp-key="${s.key}" tabindex="0" role="img" aria-label="${escapeHtml(aria)}"></div>`;
          })
          .join('')
      : `<div class="comp-seg comp-empty" style="width: 100%"></div>`;

  const legendHtml = segments
    .map((s) => {
      const label = labelMap[s.key];
      return `
        <div class="comp-legend-item" data-comp-key="${s.key}">
          <span class="comp-dot ${colorClassMap[s.key]}" aria-hidden="true"></span>
          <span class="comp-name">${escapeHtml(label)}</span>
          <span class="comp-val">${escapeHtml(formatCompactNumber(s.tokens, locale))} · ${escapeHtml(formatPercent(s.pct, locale, s.pct < 1 && s.pct > 0 ? 1 : s.pct >= 10 ? 0 : 1))}</span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="comp-wrap" data-comp-wrap>
      <div class="comp-bar" role="group" aria-label="${escapeHtml(t.tokenComposition)}">${barHtml}</div>
      <div class="comp-legend">${legendHtml}</div>
      <div class="chart-tooltip comp-tooltip" data-comp-tooltip hidden></div>
    </div>
  `;
}

export function renderModelFamilyIcon(family: string, baseName: string): string {
  const lower = `${family} ${baseName}`.toLowerCase();
  if (lower.includes('orchestrator')) {
    return `<span class="model-badge fam-orchestrator" aria-hidden="true">OR</span>`;
  }
  if (family === 'Gemini') {
    return `<span class="model-badge fam-gemini" aria-hidden="true">G</span>`;
  }
  if (family === 'Claude') {
    return `<span class="model-badge fam-claude" aria-hidden="true">C</span>`;
  }
  if (family === 'OpenAI') {
    return `<span class="model-badge fam-openai" aria-hidden="true">O</span>`;
  }
  return `<span class="model-badge" aria-hidden="true">M</span>`;
}

export function renderBrandMark(): string {
  return `
    <svg class="brand-mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="13" width="3.8" height="8" rx="1.4" fill="var(--accent-cache-read)"/>
      <rect x="7.8" y="8.5" width="3.8" height="12.5" rx="1.4" fill="var(--accent-input)"/>
      <rect x="13.1" y="4" width="3.8" height="17" rx="1.4" fill="var(--accent-output)"/>
      <rect x="18.4" y="9.5" width="3.8" height="11.5" rx="1.4" fill="var(--accent-cache-write)"/>
    </svg>
  `;
}

export function renderFolderIcon(isUnassigned: boolean): string {
  if (isUnassigned) {
    return `<svg class="folder-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 4.25A1.75 1.75 0 0 1 4.25 2.5h7.5a1.75 1.75 0 0 1 1.75 1.75v5.5a1.75 1.75 0 0 1-1.75 1.75H6.5L3.5 13.75V11.5h-.25A.75.75 0 0 1 2.5 10.75v-6.5Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>`;
  }
  return `<svg class="folder-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.4 1.6H12.5A1.5 1.5 0 0 1 14 6.1v5.4a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>`;
}

export function renderInfoIcon(): string {
  return `<svg class="info-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.25"/><path d="M8 7.25v3.5M8 5.25h.01" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>`;
}
