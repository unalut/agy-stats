/**
 * @fileoverview Aggregates local read-only scan results into the AGY Stats
 * dashboard payload:
 * - Date range & project filtering (local calendar days, DST-safe)
 * - Summary KPIs (sessions, subagents, prompts, tokens, cost, active days, streaks)
 * - Daily / hourly activity buckets
 * - Token composition breakdown
 * - Efficiency metrics
 * - Merged model breakdown with speed & detail metrics
 */

import { calculateCallCostUsd, loadPricingCatalog, resolveModelInfo, USD_TO_EUR_RATE } from './model-catalog.mjs';
import { DEFAULT_PREFERENCES } from './preferences.mjs';

export { USD_TO_EUR_RATE };

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function toLocalDateKey(tsMs) {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDateKey(dateKey) {
  const m = String(dateKey || '').trim().match(DATE_KEY_RE);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

export function startOfLocalDayMs(tsMs) {
  const d = new Date(tsMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

export function endOfLocalDayMs(tsMs) {
  const d = new Date(tsMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

function addLocalDays(dateObj, deltaDays) {
  return new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate() + deltaDays, 0, 0, 0, 0);
}

function enumerateLocalDateKeys(startDateObj, endDateObj) {
  const keys = [];
  let cursor = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate(), 0, 0, 0, 0);
  const endKey = toLocalDateKey(endDateObj.getTime());
  let guard = 0;
  while (guard < 3660) {
    const k = toLocalDateKey(cursor.getTime());
    keys.push(k);
    if (k >= endKey) break;
    cursor = addLocalDays(cursor, 1);
    guard++;
  }
  return keys;
}

export function computeStreaks(activeDateKeys, todayDateKey) {
  if (!activeDateKeys || activeDateKeys.size === 0) {
    return { longestStreakDays: 0, currentStreakDays: 0 };
  }
  const sorted = [...activeDateKeys].sort();
  let longest = 1;
  let run = 1;

  for (let i = 1; i < sorted.length; i++) {
    const prev = parseLocalDateKey(sorted[i - 1]);
    if (!prev) {
      run = 1;
      continue;
    }
    const nextExpected = toLocalDateKey(addLocalDays(prev, 1).getTime());
    if (sorted[i] === nextExpected) {
      run++;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  let current = 0;
  const todayObj = parseLocalDateKey(todayDateKey);
  if (todayObj) {
    let cursor = todayObj;
    const yesterdayKey = toLocalDateKey(addLocalDays(todayObj, -1).getTime());
    if (!activeDateKeys.has(todayDateKey) && activeDateKeys.has(yesterdayKey)) {
      cursor = addLocalDays(todayObj, -1);
    }
    while (activeDateKeys.has(toLocalDateKey(cursor.getTime()))) {
      current++;
      cursor = addLocalDays(cursor, -1);
    }
  }

  return { longestStreakDays: longest, currentStreakDays: current };
}

function mean(nums) {
  if (!nums.length) return null;
  const sum = nums.reduce((acc, n) => acc + n, 0);
  return Number((sum / nums.length).toFixed(1));
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return null;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.floor((sortedNums.length - 1) * p)));
  return Number(sortedNums[idx].toFixed(2));
}

function resolveDateRange(range, startDateStr, endDateStr, nowMs) {
  const normRange = ['today', '7d', '30d', '90d', 'all', 'custom'].includes(range) ? range : 'all';
  const todayStart = new Date(startOfLocalDayMs(nowMs));
  const todayEndMs = endOfLocalDayMs(nowMs);
  const todayKey = toLocalDateKey(nowMs);

  if (normRange === 'today') {
    return {
      range: 'today',
      granularity: 'hourly',
      startMs: todayStart.getTime(),
      endMs: todayEndMs,
      startDateKey: todayKey,
      endDateKey: todayKey,
      bounded: true,
    };
  }

  if (normRange === '7d' || normRange === '30d' || normRange === '90d') {
    const days = normRange === '7d' ? 7 : normRange === '30d' ? 30 : 90;
    const startObj = addLocalDays(todayStart, -(days - 1));
    return {
      range: normRange,
      granularity: 'daily',
      startMs: startObj.getTime(),
      endMs: todayEndMs,
      startDateKey: toLocalDateKey(startObj.getTime()),
      endDateKey: todayKey,
      bounded: true,
    };
  }

  if (normRange === 'custom') {
    let sObj = parseLocalDateKey(startDateStr) || addLocalDays(todayStart, -6);
    let eObj = parseLocalDateKey(endDateStr) || todayStart;
    if (sObj.getTime() > eObj.getTime()) {
      const tmp = sObj;
      sObj = eObj;
      eObj = tmp;
    }
    const sKey = toLocalDateKey(sObj.getTime());
    const eKey = toLocalDateKey(eObj.getTime());
    return {
      range: 'custom',
      granularity: sKey === eKey ? 'hourly' : 'daily',
      startMs: sObj.getTime(),
      endMs: endOfLocalDayMs(eObj.getTime()),
      startDateKey: sKey,
      endDateKey: eKey,
      bounded: true,
    };
  }

  return {
    range: 'all',
    granularity: 'daily',
    startMs: 0,
    endMs: todayEndMs,
    startDateKey: '',
    endDateKey: todayKey,
    bounded: false,
  };
}

function buildProjectsList(conversations) {
  const map = new Map();
  for (const c of conversations) {
    const key = c.projectKey || '__unassigned__';
    const name = c.projectName || 'Unassigned';
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        name,
        existsOnDisk: c.projectExistsOnDisk ?? null,
        sessionCount: 0,
        callCount: 0,
        lastTimestampMs: 0,
      };
      map.set(key, entry);
    }
    if (!c.parentConversationId) entry.sessionCount++;
    entry.callCount += c.calls.length;
    if (c.lastTimestampMs > entry.lastTimestampMs) entry.lastTimestampMs = c.lastTimestampMs;
  }

  return [...map.values()]
    .sort((a, b) => {
      if (a.key === '__unassigned__') return 1;
      if (b.key === '__unassigned__') return -1;
      return b.callCount - a.callCount || b.sessionCount - a.sessionCount || a.name.localeCompare(b.name);
    })
    .map((p) => ({
      key: p.key,
      name: p.name,
      existsOnDisk: p.existsOnDisk,
      sessionCount: p.sessionCount,
    }));
}

function createEmptyBucket(key, label, dateKey) {
  return {
    key,
    label,
    dateKey,
    steps: 0,
    prompts: 0,
    sessionIds: new Set(),
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

export function buildStatistics(scanResult, options = {}) {
  const nowMs = Number(options.nowMs) || Date.now();
  const catalog = options.catalog || loadPricingCatalog();
  const preferences = { ...DEFAULT_PREFERENCES, ...(options.preferences || {}) };
  const allConversations = scanResult?.conversations || [];
  const projects = buildProjectsList(allConversations);

  const selectedProject =
    options.project && options.project !== 'all' && projects.some((p) => p.key === options.project)
      ? options.project
      : 'all';

  const rangeSpec = resolveDateRange(options.range || 'all', options.startDate, options.endDate, nowMs);
  const todayKey = toLocalDateKey(nowMs);

  const projectConversations =
    selectedProject === 'all'
      ? allConversations
      : allConversations.filter((c) => c.projectKey === selectedProject);

  // Filter calls and prompts into range
  let topLevelSessions = 0;
  let subagentSessions = 0;
  let topLevelPrompts = 0;
  let subagentPrompts = 0;

  let totalSteps = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoning = 0;
  let totalResponseOutput = 0;
  let totalCacheRead = 0;
  let totalCacheWrite = 0;
  let totalCostUsd = 0;

  const activeDayKeys = new Set();
  const matchedEvents = [];
  const modelGroups = new Map();
  const projectGroups = new Map();
  let earliestActiveMs = Infinity;

  for (const conv of projectConversations) {
    const isSubagent = Boolean(conv.parentConversationId);
    const filteredCalls = [];

    for (const call of conv.calls) {
      const ts = call.timestampMs || (rangeSpec.bounded ? 0 : conv.lastTimestampMs || 0);
      if (rangeSpec.bounded) {
        if (!ts || ts < rangeSpec.startMs || ts > rangeSpec.endMs) continue;
      }
      filteredCalls.push({ call, ts });
    }

    const filteredPromptTs = [];
    for (const pts of conv.promptTimestamps || []) {
      const ts = pts || (rangeSpec.bounded ? 0 : conv.lastTimestampMs || 0);
      if (rangeSpec.bounded) {
        if (!ts || ts < rangeSpec.startMs || ts > rangeSpec.endMs) continue;
      }
      filteredPromptTs.push(ts);
    }

    if (filteredCalls.length === 0 && filteredPromptTs.length === 0) {
      continue;
    }

    const pKey = conv.projectKey || '__unassigned__';
    let pGroup = projectGroups.get(pKey);
    if (!pGroup) {
      pGroup = {
        key: pKey,
        name: conv.projectName || 'Unassigned',
        path: conv.projectPath || '',
        existsOnDisk: conv.projectExistsOnDisk ?? null,
        sessions: 0,
        subagents: 0,
        prompts: 0,
        steps: 0,
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        models: new Map(),
      };
      projectGroups.set(pKey, pGroup);
    }

    if (isSubagent) {
      subagentSessions++;
      subagentPrompts += filteredPromptTs.length;
      pGroup.subagents++;
    } else {
      topLevelSessions++;
      topLevelPrompts += filteredPromptTs.length;
      pGroup.sessions++;
      pGroup.prompts += filteredPromptTs.length;
    }

    for (const ts of filteredPromptTs) {
      if (ts > 0) {
        const dk = toLocalDateKey(ts);
        activeDayKeys.add(dk);
        if (ts < earliestActiveMs) earliestActiveMs = ts;
        if (!isSubagent) {
          matchedEvents.push({ kind: 'prompt', ts, dateKey: dk, conversationId: conv.conversationId, isSubagent });
        }
      }
    }

    for (const { call, ts } of filteredCalls) {
      const info = resolveModelInfo(call.model, call.modelDisplayName, catalog);
      const callCostUsd = calculateCallCostUsd(call, info);
      const costVal = callCostUsd !== null && Number.isFinite(callCostUsd) ? callCostUsd : 0;

      const inputTokens = call.inputTokens || 0;
      const outputTokens = call.outputTokens || 0;
      const reasoningTokens = call.thinkingTokens || 0;
      const responseOutputTokens = call.responseOutputTokens || Math.max(0, outputTokens - reasoningTokens);
      const cacheReadTokens = call.cacheReadTokens || 0;
      const cacheWriteTokens = call.cacheWriteTokens || 0;
      const callTotalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;

      totalSteps++;
      totalInput += inputTokens;
      totalOutput += outputTokens;
      totalReasoning += reasoningTokens;
      totalResponseOutput += responseOutputTokens;
      totalCacheRead += cacheReadTokens;
      totalCacheWrite += cacheWriteTokens;
      totalCostUsd += costVal;

      pGroup.steps++;
      pGroup.inputTokens += inputTokens;
      pGroup.outputTokens += outputTokens;
      pGroup.reasoningTokens += reasoningTokens;
      pGroup.cacheReadTokens += cacheReadTokens;
      pGroup.cacheWriteTokens += cacheWriteTokens;
      pGroup.totalTokens += callTotalTokens;
      pGroup.costUsd += costVal;

      let pm = pGroup.models.get(info.groupKey);
      if (!pm) {
        pm = {
          baseName: info.baseName,
          effort: info.effort,
          label: info.effort ? `${info.baseName} (${info.effort})` : info.baseName,
          totalTokens: 0,
          costUsd: 0,
        };
        pGroup.models.set(info.groupKey, pm);
      }
      pm.totalTokens += callTotalTokens;
      pm.costUsd += costVal;

      if (ts > 0) {
        const dk = toLocalDateKey(ts);
        activeDayKeys.add(dk);
        if (ts < earliestActiveMs) earliestActiveMs = ts;
        matchedEvents.push({
          kind: 'call',
          ts,
          dateKey: dk,
          conversationId: conv.conversationId,
          isSubagent,
          inputTokens,
          outputTokens,
          reasoningTokens,
          cacheReadTokens,
          cacheWriteTokens,
          totalTokens: callTotalTokens,
          costUsd: costVal,
        });
      }

      let g = modelGroups.get(info.groupKey);
      if (!g) {
        g = {
          key: info.groupKey,
          baseName: info.baseName,
          effort: info.effort,
          label: info.effort ? `${info.baseName} (${info.effort})` : info.baseName,
          family: info.family,
          providerLabel: info.providerLabel,
          steps: 0,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          responseOutputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 0,
          costUsd: 0,
          pricedCalls: 0,
          tpsList: [],
          streamTpsList: [],
          ttftList: [],
        };
        modelGroups.set(info.groupKey, g);
      }

      g.steps++;
      g.inputTokens += inputTokens;
      g.outputTokens += outputTokens;
      g.reasoningTokens += reasoningTokens;
      g.responseOutputTokens += responseOutputTokens;
      g.cacheReadTokens += cacheReadTokens;
      g.cacheWriteTokens += cacheWriteTokens;
      g.totalTokens += callTotalTokens;
      if (callCostUsd !== null && Number.isFinite(callCostUsd)) {
        g.costUsd += callCostUsd;
        g.pricedCalls++;
      }
      if (call.tps !== null && outputTokens >= 20) g.tpsList.push(call.tps);
      if (call.streamingTps !== null && outputTokens >= 20) g.streamTpsList.push(call.streamingTps);
      if (call.ttftSec !== null) g.ttftList.push(call.ttftSec);
    }
  }

  // Build activity buckets
  const buckets = [];
  const bucketByKey = new Map();
  let effectiveStartDateKey = rangeSpec.startDateKey;
  const effectiveEndDateKey = rangeSpec.endDateKey || todayKey;

  if (rangeSpec.granularity === 'hourly') {
    const dk = effectiveStartDateKey || todayKey;
    for (let h = 0; h < 24; h++) {
      const hh = `${String(h).padStart(2, '0')}:00`;
      const b = createEmptyBucket(`${dk}T${hh}`, hh, dk);
      buckets.push(b);
      bucketByKey.set(h, b);
    }
    for (const ev of matchedEvents) {
      const hour = new Date(ev.ts).getHours();
      const b = bucketByKey.get(hour);
      if (!b) continue;
      if (!ev.isSubagent) b.sessionIds.add(ev.conversationId);
      if (ev.kind === 'prompt') {
        b.prompts++;
      } else {
        b.steps++;
        b.inputTokens += ev.inputTokens;
        b.outputTokens += ev.outputTokens;
        b.reasoningTokens += ev.reasoningTokens;
        b.cacheReadTokens += ev.cacheReadTokens;
        b.cacheWriteTokens += ev.cacheWriteTokens;
        b.totalTokens += ev.totalTokens;
        b.costUsd += ev.costUsd;
      }
    }
  } else {
    let startObj;
    const endObj = parseLocalDateKey(effectiveEndDateKey) || new Date(startOfLocalDayMs(nowMs));
    if (rangeSpec.bounded && effectiveStartDateKey) {
      startObj = parseLocalDateKey(effectiveStartDateKey) || addLocalDays(endObj, -13);
    } else if (Number.isFinite(earliestActiveMs)) {
      startObj = new Date(startOfLocalDayMs(earliestActiveMs));
      effectiveStartDateKey = toLocalDateKey(startObj.getTime());
    } else {
      startObj = addLocalDays(endObj, -13);
      effectiveStartDateKey = toLocalDateKey(startObj.getTime());
    }

    const dateKeys = enumerateLocalDateKeys(startObj, endObj);
    for (const dk of dateKeys) {
      const b = createEmptyBucket(dk, dk, dk);
      buckets.push(b);
      bucketByKey.set(dk, b);
    }
    for (const ev of matchedEvents) {
      const b = bucketByKey.get(ev.dateKey);
      if (!b) continue;
      if (!ev.isSubagent) b.sessionIds.add(ev.conversationId);
      if (ev.kind === 'prompt') {
        b.prompts++;
      } else {
        b.steps++;
        b.inputTokens += ev.inputTokens;
        b.outputTokens += ev.outputTokens;
        b.reasoningTokens += ev.reasoningTokens;
        b.cacheReadTokens += ev.cacheReadTokens;
        b.cacheWriteTokens += ev.cacheWriteTokens;
        b.totalTokens += ev.totalTokens;
        b.costUsd += ev.costUsd;
      }
    }
  }

  let maxSteps = 0;
  let maxTokens = 0;
  const serializedBuckets = buckets.map((b) => {
    if (b.steps > maxSteps) maxSteps = b.steps;
    if (b.totalTokens > maxTokens) maxTokens = b.totalTokens;
    return {
      key: b.key,
      label: b.label,
      dateKey: b.dateKey,
      steps: b.steps,
      prompts: b.prompts,
      sessions: b.sessionIds.size,
      inputTokens: b.inputTokens,
      outputTokens: b.outputTokens,
      reasoningTokens: b.reasoningTokens,
      cacheReadTokens: b.cacheReadTokens,
      cacheWriteTokens: b.cacheWriteTokens,
      totalTokens: b.totalTokens,
      costUsd: Number(b.costUsd.toFixed(4)),
    };
  });

  const totalTokens = totalInput + totalOutput + totalCacheRead + totalCacheWrite;
  const totalInputAll = totalInput + totalCacheRead;
  const cacheHitRatePct = totalInputAll > 0 ? Number(((totalCacheRead / totalInputAll) * 100).toFixed(1)) : 0;
  const reasoningSharePct = totalOutput > 0 ? Number(((totalReasoning / totalOutput) * 100).toFixed(1)) : 0;

  const sessionDenom = topLevelSessions > 0 ? topLevelSessions : subagentSessions;
  const costPerSessionUsd = sessionDenom > 0 ? Number((totalCostUsd / sessionDenom).toFixed(4)) : 0;
  const costPerMillionTokensUsd =
    totalTokens > 0 ? Number(((totalCostUsd / totalTokens) * 1_000_000).toFixed(4)) : 0;
  const tokensPerSession = sessionDenom > 0 ? Math.round(totalTokens / sessionDenom) : 0;
  const stepsPerSession = sessionDenom > 0 ? Number((totalSteps / sessionDenom).toFixed(1)) : 0;

  const { longestStreakDays, currentStreakDays } = computeStreaks(activeDayKeys, todayKey);

  const pctOfTotal = (val) => (totalTokens > 0 ? Number(((val / totalTokens) * 100).toFixed(1)) : 0);
  const tokenComposition = [
    { key: 'input', tokens: totalInput, pct: pctOfTotal(totalInput) },
    { key: 'output', tokens: totalOutput, pct: pctOfTotal(totalOutput) },
    { key: 'cacheRead', tokens: totalCacheRead, pct: pctOfTotal(totalCacheRead) },
    { key: 'cacheWrite', tokens: totalCacheWrite, pct: pctOfTotal(totalCacheWrite) },
  ];

  const models = [...modelGroups.values()]
    .map((g) => {
      g.tpsList.sort((a, b) => a - b);
      g.streamTpsList.sort((a, b) => a - b);
      g.ttftList.sort((a, b) => a - b);
      const inAll = g.inputTokens + g.cacheReadTokens;
      return {
        key: g.key,
        baseName: g.baseName,
        effort: g.effort,
        label: g.label,
        family: g.family,
        providerLabel: g.providerLabel,
        steps: g.steps,
        inputTokens: g.inputTokens,
        outputTokens: g.outputTokens,
        reasoningTokens: g.reasoningTokens,
        responseOutputTokens: g.responseOutputTokens,
        cacheReadTokens: g.cacheReadTokens,
        cacheWriteTokens: g.cacheWriteTokens,
        totalTokens: g.totalTokens,
        cacheHitRatePct: inAll > 0 ? Number(((g.cacheReadTokens / inAll) * 100).toFixed(1)) : 0,
        costUsd: Number(g.costUsd.toFixed(4)),
        pricedCalls: g.pricedCalls,
        avgTps: mean(g.tpsList),
        avgStreamingTps: mean(g.streamTpsList),
        medianTtftSec: percentile(g.ttftList, 0.5),
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.steps - a.steps);

  const projectBreakdown = [...projectGroups.values()]
    .map((p) => {
      const inAll = p.inputTokens + p.cacheReadTokens;
      const topModels = [...p.models.values()]
        .sort((a, b) => b.totalTokens - a.totalTokens || b.costUsd - a.costUsd)
        .slice(0, 3)
        .map((m) => ({
          baseName: m.baseName,
          effort: m.effort,
          label: m.label,
          totalTokens: m.totalTokens,
          costUsd: Number(m.costUsd.toFixed(4)),
        }));
      return {
        key: p.key,
        name: p.name,
        path: p.path,
        existsOnDisk: p.existsOnDisk,
        sessions: p.sessions,
        subagents: p.subagents,
        prompts: p.prompts,
        steps: p.steps,
        inputTokens: p.inputTokens,
        outputTokens: p.outputTokens,
        reasoningTokens: p.reasoningTokens,
        cacheReadTokens: p.cacheReadTokens,
        cacheWriteTokens: p.cacheWriteTokens,
        totalTokens: p.totalTokens,
        cacheHitRatePct: inAll > 0 ? Number(((p.cacheReadTokens / inAll) * 100).toFixed(1)) : 0,
        costUsd: Number(p.costUsd.toFixed(4)),
        topModels,
      };
    })
    .sort(
      (a, b) =>
        b.totalTokens - a.totalTokens ||
        b.costUsd - a.costUsd ||
        b.steps - a.steps ||
        a.name.localeCompare(b.name)
    );

  return {
    summary: {
      sessions: topLevelSessions,
      subagents: subagentSessions,
      prompts: topLevelPrompts,
      subagentPrompts,
      steps: totalSteps,
      tokens: {
        total: totalTokens,
        input: totalInput,
        output: totalOutput,
        reasoning: totalReasoning,
        responseOutput: totalResponseOutput,
        cacheRead: totalCacheRead,
        cacheWrite: totalCacheWrite,
      },
      apiCostUsd: Number(totalCostUsd.toFixed(4)),
      activeDays: activeDayKeys.size,
      longestStreakDays,
      currentStreakDays,
    },
    activity: {
      granularity: rangeSpec.granularity,
      startDateKey: effectiveStartDateKey || todayKey,
      endDateKey: effectiveEndDateKey,
      maxSteps,
      maxTokens,
      buckets: serializedBuckets,
    },
    tokenComposition,
    efficiency: {
      cacheHitRatePct,
      costPerSessionUsd,
      costPerMillionTokensUsd,
      tokensPerSession,
      stepsPerSession,
      reasoningSharePct,
    },
    models,
    projectBreakdown,
    projects,
    meta: {
      generatedAtMs: nowMs,
      range: rangeSpec.range,
      startDate: effectiveStartDateKey || todayKey,
      endDate: effectiveEndDateKey,
      project: selectedProject,
      granularity: rangeSpec.granularity,
      fxRateEur: USD_TO_EUR_RATE,
      pricingCatalogVersion: catalog.catalogVersion || '2026.12.19.1',
      pricingUpdatedAt: catalog.updatedAt || '2026-12-19',
      totalConversationsScanned: scanResult?.audit?.totalConversations || allConversations.length,
      archivedDeletedConversations: scanResult?.audit?.archivedDeletedConversations || 0,
      scanDurationMs: scanResult?.audit?.scanDurationMs || 0,
      cacheHits: scanResult?.audit?.cacheHits || 0,
      cacheMisses: scanResult?.audit?.cacheMisses || 0,
      preferences,
    },
  };
}
