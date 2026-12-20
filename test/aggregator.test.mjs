import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStatistics, computeStreaks } from '../src/server/aggregator.mjs';
import { calculateCallCostUsd, loadPricingCatalog, prettifyModelName, resolveModelInfo } from '../src/server/model-catalog.mjs';

function localMs(y, m, d, h = 12, min = 0) {
  return new Date(y, m - 1, d, h, min, 0, 0).getTime();
}

describe('model-catalog normalization', () => {
  const catalog = loadPricingCatalog();

  it('formats version numbers cleanly and merges display-name and raw-id variants', () => {
    assert.equal(prettifyModelName('claude-opus-5-5-medium'), 'Claude Opus 5.5 Medium');
    assert.equal(prettifyModelName('claude-sonnet-4-6'), 'Claude Sonnet 4.6');
    assert.equal(prettifyModelName('gemini-3.8-flash-tiered'), 'Gemini 3.8 Flash');

    const a = resolveModelInfo('claude-opus-5-5-medium', '', catalog);
    const b = resolveModelInfo('claude-opus-5-5-medium', 'Claude Opus 5.5 (Medium)', catalog);
    assert.equal(a.baseName, 'Claude Opus 5.5');
    assert.equal(a.effort, 'medium');
    assert.equal(a.groupKey, b.groupKey);
    assert.equal(a.providerLabel, 'Anthropic');

    const n1 = resolveModelInfo('gemini-4-neon', 'Gemini 4 Neon (High)', catalog);
    const n2 = resolveModelInfo('gemini-4-neon-b', 'Gemini 4 Neon (High)', catalog);
    assert.equal(n1.groupKey, n2.groupKey);
    assert.equal(n1.baseName, 'Gemini 4 Neon');
    assert.equal(n1.effort, 'high');
    assert.equal(n1.providerLabel, 'Google');

    const hel = resolveModelInfo('gemini-4-helium', 'Gemini Helium', catalog);
    assert.equal(hel.family, 'Gemini');
    assert.ok(hel.pricingEntry, 'gemini-4-helium must have offline pricing entry');
    const helCost = calculateCallCostUsd(
      { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000, timestampMs: Date.now() },
      hel
    );
    assert.equal(Number(helCost.toFixed(4)), 9.075);
  });
});

describe('aggregator', () => {
  it('computes streaks safely across month boundaries and DST transitions', () => {
    const active = new Set([
      '2026-03-28',
      '2026-03-29', // EU spring DST transition day
      '2026-03-30',
      '2026-03-31',
      '2026-04-01', // month boundary
      '2026-04-05',
      '2026-04-06',
    ]);
    const res = computeStreaks(active, '2026-04-06');
    assert.equal(res.longestStreakDays, 5);
    assert.equal(res.currentStreakDays, 2);
  });

  it('aggregates sessions, subagents, prompts, efficiency, models, ranges, and project filters accurately', () => {
    const nowMs = localMs(2026, 12, 16, 20, 0);
    const scanResult = {
      conversations: [
        {
          conversationId: 'c1',
          title: 'Main Alpha',
          workspaces: ['file:///Users/test/Alpha'],
          parentConversationId: '',
          projectKey: '/Users/test/Alpha',
          projectName: 'Alpha',
          promptTimestamps: [localMs(2026, 12, 15, 10, 0), localMs(2026, 12, 16, 14, 0)],
          firstTimestampMs: localMs(2026, 12, 15, 10, 0),
          lastTimestampMs: localMs(2026, 12, 16, 14, 5),
          calls: [
            {
              timestampMs: localMs(2026, 12, 15, 10, 1),
              model: 'gemini-4-neon',
              modelDisplayName: 'Gemini 4 Neon (High)',
              inputTokens: 100_000,
              cacheReadTokens: 900_000,
              cacheWriteTokens: 0,
              outputTokens: 20_000,
              thinkingTokens: 12_000,
              responseOutputTokens: 8_000,
              tps: 80,
              streamingTps: 100,
              ttftSec: 0.9,
            },
            {
              timestampMs: localMs(2026, 12, 16, 14, 1),
              model: 'gemini-4-neon-b',
              modelDisplayName: 'Gemini 4 Neon (High)',
              inputTokens: 50_000,
              cacheReadTokens: 450_000,
              cacheWriteTokens: 0,
              outputTokens: 10_000,
              thinkingTokens: 6_000,
              responseOutputTokens: 4_000,
              tps: 90,
              streamingTps: 110,
              ttftSec: 0.7,
            },
          ],
        },
        {
          conversationId: 'c1-sub',
          title: 'Subagent Alpha',
          workspaces: ['file:///Users/test/Alpha'],
          parentConversationId: 'c1',
          projectKey: '/Users/test/Alpha',
          projectName: 'Alpha',
          promptTimestamps: [localMs(2026, 12, 16, 14, 2)],
          firstTimestampMs: localMs(2026, 12, 16, 14, 2),
          lastTimestampMs: localMs(2026, 12, 16, 14, 3),
          calls: [
            {
              timestampMs: localMs(2026, 12, 16, 14, 2),
              model: 'gemini-4-hydrogen',
              modelDisplayName: 'Gemini 4 Hydrogen (Medium)',
              inputTokens: 50_000,
              cacheReadTokens: 450_000,
              cacheWriteTokens: 0,
              outputTokens: 10_000,
              thinkingTokens: 2_000,
              responseOutputTokens: 8_000,
              tps: 140,
              streamingTps: 160,
              ttftSec: 0.4,
            },
          ],
        },
        {
          conversationId: 'c2',
          title: 'Older Beta',
          workspaces: ['file:///Users/test/Beta'],
          parentConversationId: '',
          projectKey: '/Users/test/Beta',
          projectName: 'Beta',
          promptTimestamps: [localMs(2026, 11, 1, 9, 0)],
          firstTimestampMs: localMs(2026, 11, 1, 9, 0),
          lastTimestampMs: localMs(2026, 11, 1, 9, 10),
          calls: [
            {
              timestampMs: localMs(2026, 11, 1, 9, 1),
              model: 'claude-opus-5-5-medium',
              modelDisplayName: '',
              inputTokens: 10_000,
              cacheReadTokens: 90_000,
              cacheWriteTokens: 0,
              outputTokens: 5_000,
              thinkingTokens: 2_500,
              responseOutputTokens: 2_500,
              tps: 60,
              streamingTps: 70,
              ttftSec: 1.2,
            },
          ],
        },
      ],
      audit: { totalConversations: 3, scanDurationMs: 12, cacheHits: 3, cacheMisses: 0 },
    };

    // 7d range excludes November Beta session
    const stats7d = buildStatistics(scanResult, { range: '7d', nowMs });
    assert.equal(stats7d.summary.sessions, 1);
    assert.equal(stats7d.summary.subagents, 1);
    assert.equal(stats7d.summary.prompts, 2); // top-level prompts only
    assert.equal(stats7d.summary.steps, 3);
    assert.equal(stats7d.summary.tokens.input, 200_000);
    assert.equal(stats7d.summary.tokens.cacheRead, 1_800_000);
    assert.equal(stats7d.summary.tokens.output, 40_000);
    assert.equal(stats7d.summary.tokens.reasoning, 20_000);
    assert.equal(stats7d.summary.tokens.total, 2_040_000);
    assert.equal(stats7d.summary.activeDays, 2);
    assert.equal(stats7d.summary.longestStreakDays, 2);
    assert.equal(stats7d.efficiency.cacheHitRatePct, 90);
    assert.equal(stats7d.efficiency.reasoningSharePct, 50);
    assert.equal(stats7d.efficiency.tokensPerSession, 2_040_000);
    assert.equal(stats7d.efficiency.stepsPerSession, 3);
    assert.ok(stats7d.summary.apiCostUsd > 0);
    assert.equal(stats7d.models.length, 2); // neon + neon-b merged into 1!
    assert.equal(stats7d.activity.buckets.length, 7);
    assert.equal(stats7d.projects.length, 2); // both Alpha & Beta stay visible in dropdown

    // Today range -> 24 hourly buckets
    const statsToday = buildStatistics(scanResult, { range: 'today', nowMs });
    assert.equal(statsToday.activity.granularity, 'hourly');
    assert.equal(statsToday.activity.buckets.length, 24);
    assert.equal(statsToday.activity.buckets[14].steps, 2);
    assert.equal(statsToday.activity.buckets[14].prompts, 1);

    // Project filter to Beta in 7d -> empty range safety (zero division guarded)
    const emptyBeta = buildStatistics(scanResult, { range: '7d', project: '/Users/test/Beta', nowMs });
    assert.equal(emptyBeta.summary.sessions, 0);
    assert.equal(emptyBeta.summary.tokens.total, 0);
    assert.equal(emptyBeta.efficiency.cacheHitRatePct, 0);
    assert.equal(emptyBeta.efficiency.costPerSessionUsd, 0);
    assert.equal(emptyBeta.efficiency.costPerMillionTokensUsd, 0);

    // Custom single-day range on Nov 1 -> hourly granularity with Beta's Claude call
    const customNov = buildStatistics(scanResult, {
      range: 'custom',
      startDate: '2026-11-01',
      endDate: '2026-11-01',
      nowMs,
    });
    assert.equal(customNov.activity.granularity, 'hourly');
    assert.equal(customNov.summary.sessions, 1);
    assert.equal(customNov.models[0].baseName, 'Claude Opus 5.5');
    assert.equal(customNov.models[0].effort, 'medium');
  });

  it('builds projectBreakdown including deleted folders and unassigned chats with exact token/step totals', () => {
    const nowMs = localMs(2026, 12, 19, 13, 0);
    const scanResult = {
      conversations: [
        {
          conversationId: 'p1',
          title: 'Active Folder',
          workspaces: ['file:///Users/test/ActiveRepo'],
          parentConversationId: '',
          projectKey: '/Users/test/ActiveRepo',
          projectName: 'ActiveRepo',
          projectPath: '/Users/test/ActiveRepo',
          projectExistsOnDisk: true,
          promptTimestamps: [localMs(2026, 12, 18, 10, 0)],
          firstTimestampMs: localMs(2026, 12, 18, 10, 0),
          lastTimestampMs: localMs(2026, 12, 18, 10, 5),
          calls: [
            {
              timestampMs: localMs(2026, 12, 18, 10, 1),
              model: 'gemini-4-neon',
              modelDisplayName: 'Gemini 4 Neon (High)',
              inputTokens: 100_000,
              cacheReadTokens: 400_000,
              cacheWriteTokens: 0,
              outputTokens: 20_000,
              thinkingTokens: 10_000,
              responseOutputTokens: 10_000,
              tps: 90,
              streamingTps: 100,
              ttftSec: 0.8,
            },
          ],
        },
        {
          conversationId: 'p2',
          title: 'Deleted Folder Session',
          workspaces: ['file:///Users/test/DeletedRepo'],
          parentConversationId: '',
          projectKey: '/Users/test/DeletedRepo',
          projectName: 'DeletedRepo',
          projectPath: '/Users/test/DeletedRepo',
          projectExistsOnDisk: false,
          promptTimestamps: [localMs(2026, 12, 17, 11, 0), localMs(2026, 12, 17, 11, 10)],
          firstTimestampMs: localMs(2026, 12, 17, 11, 0),
          lastTimestampMs: localMs(2026, 12, 17, 11, 15),
          calls: [
            {
              timestampMs: localMs(2026, 12, 17, 11, 1),
              model: 'gemini-4-hydrogen',
              modelDisplayName: 'Gemini 4 Hydrogen (High)',
              inputTokens: 200_000,
              cacheReadTokens: 800_000,
              cacheWriteTokens: 0,
              outputTokens: 50_000,
              thinkingTokens: 25_000,
              responseOutputTokens: 25_000,
              tps: 120,
              streamingTps: 130,
              ttftSec: 0.4,
            },
          ],
        },
        {
          conversationId: 'p3',
          title: 'Unassigned Chat',
          workspaces: [],
          parentConversationId: '',
          projectKey: '__unassigned__',
          projectName: 'Unassigned',
          projectPath: '',
          projectExistsOnDisk: null,
          promptTimestamps: [localMs(2026, 12, 19, 9, 0)],
          firstTimestampMs: localMs(2026, 12, 19, 9, 0),
          lastTimestampMs: localMs(2026, 12, 19, 9, 2),
          calls: [
            {
              timestampMs: localMs(2026, 12, 19, 9, 1),
              model: 'claude-opus-5-5-medium',
              modelDisplayName: 'Claude Opus 5.5 (Medium)',
              inputTokens: 10_000,
              cacheReadTokens: 40_000,
              cacheWriteTokens: 0,
              outputTokens: 5_000,
              thinkingTokens: 1_000,
              responseOutputTokens: 4_000,
              tps: 60,
              streamingTps: 70,
              ttftSec: 1.0,
            },
          ],
        },
      ],
      audit: { totalConversations: 3, scanDurationMs: 5, cacheHits: 3, cacheMisses: 0 },
    };

    const stats = buildStatistics(scanResult, { range: 'all', nowMs });
    assert.equal(stats.projectBreakdown.length, 3);
    // Ordered by totalTokens desc: DeletedRepo (1,050,000) > ActiveRepo (520,000) > Unassigned (55,000)
    assert.equal(stats.projectBreakdown[0].name, 'DeletedRepo');
    assert.equal(stats.projectBreakdown[0].existsOnDisk, false);
    assert.equal(stats.projectBreakdown[0].totalTokens, 1_050_000);
    assert.equal(stats.projectBreakdown[0].prompts, 2);
    assert.equal(stats.projectBreakdown[0].cacheHitRatePct, 80);
    assert.equal(stats.projectBreakdown[0].topModels[0].baseName, 'Gemini 4 Hydrogen');
    assert.ok(stats.projectBreakdown[0].costUsd > 0);

    assert.equal(stats.projectBreakdown[1].name, 'ActiveRepo');
    assert.equal(stats.projectBreakdown[1].existsOnDisk, true);

    assert.equal(stats.projectBreakdown[2].key, '__unassigned__');
    assert.equal(stats.projectBreakdown[2].existsOnDisk, null);

    // Exact sum consistency with top-level summary
    const sumTokens = stats.projectBreakdown.reduce((acc, p) => acc + p.totalTokens, 0);
    const sumSteps = stats.projectBreakdown.reduce((acc, p) => acc + p.steps, 0);
    assert.equal(sumTokens, stats.summary.tokens.total);
    assert.equal(sumSteps, stats.summary.steps);
  });
});
