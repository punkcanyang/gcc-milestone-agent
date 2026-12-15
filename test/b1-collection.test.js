/**
 * __ai_context__：離線驗證 GitHub 各來源的分頁完整性、時間邊界與 CI 候選證據。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectFromProviders, getProvider } from '../src/providers/index.js';
import { makeTimeFilter } from '../src/providers/types.js';
import { evaluateMilestoneRules } from '../src/rule-engine.js';

const owner = 'example', name = 'sample';
const before = '2026-10-01T11:59:59.999Z', sinceIso = '2026-10-01T12:00:00Z';
const untilIso = '2026-10-02T00:00:00Z', after = '2026-10-02T00:00:00.001Z';
const context = { owner, name, sinceIso, untilIso };
const base = `https://api.github.com/repos/${owner}/${name}`;

function response(data, next) {
    const headers = new Headers();
    if (next) headers.set('link', `<${next}>; rel="next"`);
    return { ok: true, headers, json: async () => data };
}

test('B.1: a success on run 21 counts both in CI statistics and rule evidence', async t => {
    const workflow_runs = Array.from({ length: 21 }, (_, i) => ({
        created_at: sinceIso, conclusion: i === 20 ? 'success' : 'failure', html_url: `https://example.org/run/${i + 1}`
    }));
    t.mock.method(globalThis, 'fetch', async () => response({ total_count: 21, workflow_runs }));
    const result = await getProvider('github-actions').collect(context);
    assert.equal(result.metadata.successCount, 1);
    assert.equal(result.items.length, result.metadata.totalRuns);
    assert.equal(result.links.ci_runs.length, 5);
    const rule = evaluateMilestoneRules('', result.items, [{ condition: { type: 'ci.success' } }], context).rules[0];
    assert.equal(rule.result.semantic.verdict, 'met');
    assert.equal(rule.result.sampleLinks[0].url, 'https://example.org/run/21');
});

test('B.1: only an actual next page at the cap makes the GitHub result partial', async t => {
    let hasMore = true;
    const fetch = t.mock.method(globalThis, 'fetch', async url => {
        const { pathname, searchParams } = new URL(url);
        if (!pathname.endsWith('/releases')) return response([]);
        const page = Number(searchParams.get('page') || '1');
        const next = hasMore || page < 10 ? `${base}/releases?page=${page + 1}` : null;
        return response(Array.from({ length: 30 }, () => ({ published_at: sinceIso, prerelease: true })), next);
    });
    for (const expected of ['partial', 'complete']) {
        const result = await collectFromProviders(['github-api'], context);
        assert.equal(result.statuses['github-api'], expected);
        assert.equal(result.errors.length, hasMore ? 1 : 0);
        if (hasMore) assert.match(result.errors[0].message, /releases truncated after 10 page/);
        const info = result.providerMeta['github-api'].pagination.releases;
        assert.equal(info.truncated, hasMore);
        assert.equal(info.pages, 10);
        assert.equal(info.fetched, 300);
        hasMore = false;
    }
    assert.equal(fetch.mock.callCount(), 2 * (10 + 3));
});

test('B.1: a missing continuation for a stated larger total is partial', async t => {
    t.mock.method(globalThis, 'fetch', async () => response({ total_count: 2, workflow_runs: [{ created_at: sinceIso }] }));
    const result = await collectFromProviders(['github-actions'], context);
    assert.equal(result.statuses['github-actions'], 'partial');
    assert.match(result.errors[0].message, /missing next page/);
    assert.equal(result.providerMeta['github-actions'].pagination.runs.total, 2);
});

test('B.1: cyclic pagination stops immediately and never sends a token to another origin', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async url => {
        if (url.includes('/contributors?')) return response([], 'https://example.com/page');
        if (url.includes('/actions/runs?')) return response({ workflow_runs: [] }, url);
        return response({});
    });
    const result = await collectFromProviders(['github-actions', 'github-community'], { ...context, token: 'fixture' });
    assert.equal(result.statuses['github-actions'], 'partial');
    assert.match(result.providerMeta['github-actions'].reason, /repeated page/);
    assert.equal(result.statuses['github-community'], 'failed');
    assert.equal(fetch.mock.callCount(), 3);
    assert.ok(fetch.mock.calls.every(call => new URL(call.arguments[0]).origin === 'https://api.github.com'));
});

test('B.1: contributor counts include all fetched pages while display stays bounded', async t => {
    const page2 = `${base}/contributors?page=2`;
    t.mock.method(globalThis, 'fetch', async url => {
        if (url === base) return response({ stargazers_count: 1 });
        if (url === page2) return response([{ login: 'last' }]);
        return response(Array.from({ length: 100 }, (_, i) => ({ login: `u${i}` })), page2);
    });
    const result = await getProvider('github-community').collect(context);
    assert.equal(result.metadata.contributorCount, 101);
    assert.equal(result.metadata.pagination.contributors.pages, 2);
    assert.equal(result.links.contributors.length, 5);
    const rules = [{ source: 'github-community', condition: { type: 'metric.gte', field: 'contributorCount', value: 101 } }];
    assert.equal(evaluateMilestoneRules('', result.items, rules, context).passed, 1);
});

test('B.1: explicit unmerged and unknown GitHub PR states stay distinct', async t => {
    const pulls = [{ state: 'open' }, { state: 'closed', merged_at: null }, { state: 'closed' }, { merged_at: 'invalid' }];
    t.mock.method(globalThis, 'fetch', async url =>
        response(url.includes('/pulls?') ? pulls.map(p => ({ ...p, updated_at: sinceIso })) : []));
    const { items } = await getProvider('github-api').collect(context);
    assert.deepEqual(items.map(item => item.metadata.merged), [false, false, null, null]);
    const verdict = candidates => evaluateMilestoneRules('', candidates, [{ condition: { type: 'pull.merged' } }], context)
        .rules[0].result.semantic.verdict;
    assert.equal(verdict(items.slice(0, 2)), 'not_met');
    assert.equal(verdict(items.slice(2)), 'inconclusive');
});

test('B.1: malformed release timestamps cannot verify delivery without date filters', async t => {
    t.mock.method(globalThis, 'fetch', async url => response(url.includes('/releases?') ? [{ published_at: 'invalid' }] : []));
    const { items } = await getProvider('github-api').collect({ owner, name });
    const rule = evaluateMilestoneRules('', items, [{ condition: { type: 'release.exists' } }]).rules[0];
    assert.equal(rule.result.semantic.verdict, 'inconclusive');
});

test('C: include both bounds, support a single bound and handle the epoch', () => {
    const dates = [before, sinceIso, untilIso, after];
    assert.deepEqual(dates.filter(makeTimeFilter(sinceIso, untilIso)), [sinceIso, untilIso]);
    assert.deepEqual(dates.filter(makeTimeFilter(null, untilIso)), [before, sinceIso, untilIso]);
    assert.deepEqual(dates.filter(makeTimeFilter(sinceIso)), [sinceIso, untilIso, after]);
    assert.equal(makeTimeFilter('1970-01-01')('1969-12-31T23:59:59Z'), false);
    assert.equal(makeTimeFilter(null, '1970-01-01')('1970-01-01T00:00:00Z'), true);
    assert.throws(() => makeTimeFilter(untilIso, sinceIso), /Invalid time range/);
});

test('C: preserve a merge in range even after a later comment and stop once sorted pages predate since', async t => {
    const dates = [after, untilIso, sinceIso, before];
    const fetch = t.mock.method(globalThis, 'fetch', async url => {
        if (url.includes('/commits?')) {
            assert.equal(new URL(url).searchParams.get('until'), untilIso);
            return response(dates.map(date => ({ commit: { author: { date } } })));
        }
        if (url.includes('/pulls?')) return response([
            { merged_at: sinceIso, updated_at: after }, { state: 'open', updated_at: before }
        ], `${base}/pulls?page=2`);
        if (url.includes('/issues?')) return response(dates.map(updated_at => ({ updated_at })), `${base}/issues?page=2`);
        return response(dates.map(published_at => ({ published_at })));
    });
    const result = await getProvider('github-api').collect(context);
    assert.equal(fetch.mock.callCount(), 4);
    assert.deepEqual(result.counts, { commits: 2, pulls: 1, issues: 2, releases: 2 });
    assert.ok(result.items.every(item => [sinceIso, untilIso].includes(item.metadata.eventAt)));
    const pull = result.items.find(item => item.type === 'pull');
    assert.equal(pull.metadata.updatedAt, after);
    assert.equal(pull.metadata.mergedAt, sinceIso);
    assert.equal(result.metadata.pagination.pulls.stoppedAtSince, true);
    assert.equal(result.metadata.pagination.issues.truncated, false);
});

test('C: CI filters paged runs by exact timestamp after UTC day prefilter', async t => {
    const page2 = `${base}/actions/runs?page=2`;
    const run = created_at => ({ created_at, conclusion: 'success' });
    t.mock.method(globalThis, 'fetch', async url => {
        if (url === page2) return response({ workflow_runs: [run(sinceIso), run(before)], total_count: 4 });
        assert.equal(new URL(url).searchParams.get('created'), '2026-10-01..2026-10-02');
        return response({ workflow_runs: [run(after), run(untilIso)], total_count: 4 }, page2);
    });
    const result = await getProvider('github-actions').collect(context);
    assert.equal(result.metadata.pagination.runs.pages, 2);
    assert.equal(result.metadata.successCount, 2);
    assert.deepEqual(result.items.map(i => i.metadata.eventAt), [untilIso, sinceIso]);
});

test('C: missing event time never produces a complete empty collection within a bounded window', async t => {
    t.mock.method(globalThis, 'fetch', async url => url.includes('/actions/runs?')
        ? response({ workflow_runs: [{ conclusion: 'success' }] })
        : response(url.includes('/releases?') ? [{ published_at: 'bad' }] : []));
    const result = await collectFromProviders(['github-api', 'github-actions'], context);
    assert.deepEqual(result.statuses, { 'github-api': 'partial', 'github-actions': 'partial' });
    assert.equal(result.providerMeta['github-api'].pagination.releases.invalidTimes, 1);
    assert.equal(result.items.length, 0);
});

test('C: discussion cursor pages use the same inclusive window and retain all evidence', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async (_, options) => {
        const second = JSON.parse(options.body).query.includes('after: "page-two"');
        const dates = second ? [sinceIso, before] : [after, ...Array(5).fill(untilIso)];
        const nodes = dates.map(updatedAt => ({ updatedAt, title: 'Title', comments: { totalCount: 2 } }));
        return response({ data: { repository: {
            discussions: { totalCount: 8, nodes, pageInfo: { hasNextPage: !second, endCursor: 'page-two' } },
            answeredDiscussions: { totalCount: 0 }, unansweredDiscussions: { totalCount: 8 }
        } } });
    });
    const result = await getProvider('github-discussions').collect(context);
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal(result.metadata.pagination.discussions.pages, 2);
    assert.equal(result.metadata.totalComments, 12);
    assert.equal(result.items.filter(item => item.metadata.eventAt).length, 6);
    assert.equal(result.links.discussions.length, 5);
});

// [For Future AI] 以測試專屬 fetch 回應重現所有頁面與異常，不存取實際 GitHub。
