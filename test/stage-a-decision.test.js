import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateMilestoneRules } from '../src/rule-engine.js';
import { runMilestoneCheck, _internal } from '../src/milestone-check.js';
import { getProvider, collectFromProviders } from '../src/providers/index.js';
import { applyLlmSemanticEvaluation } from '../src/llm-semantic.js';

const release = { source: 'github-api', type: 'release', title: 'v1', url: 'https://example.org/release', metadata: { published: true, publishedAt: '2026-10-01T00:00:00Z' } };
const releaseRules = [{ id: 'ship', text: 'Ship stable release', keywords: [], condition: { type: 'release.exists' } }];
const score = ruleEval => _internal.scoreEvidence({ commits: 0, pulls: 0, issues: 0, releases: 1, rulePassRate: ruleEval.passRate, ruleEval });

test('R01: activity and bonus cannot pass failed rules; verified low activity can pass', () => {
  const result = _internal.scoreEvidence({ commits: 50, pulls: 0, issues: 0, releases: 0, rulePassRate: 0, providerBonus: 20 });
  assert.equal(result.score, 80);
  assert.equal(result.status, 'not_met');
  const low = score(evaluateMilestoneRules('', [release], releaseRules));
  assert.equal(low.status, 'met');
  assert.ok(low.score < 70);
});

test('R01: required flags and exact counts, not rounded percentages, gate completion', () => {
  const evaluation = evaluateMilestoneRules('', [release], [...releaseRules, { id: 'optional', text: 'Extra documentation', required: false, keywords: ['docs'] }]);
  assert.equal(score(evaluation).status, 'met');
  const rules = Array.from({ length: 1000 }, (_, i) => ({ ...releaseRules[0], id: String(i), result: { passed: i !== 999, semantic: { verdict: i === 999 ? 'not_met' : 'met' } } }));
  assert.notEqual(score({ passRate: 100, rules }).status, 'met');
  assert.equal(score({ passRate: 0, rules: [] }).status, 'inconclusive');
});

for (const title of ['Do not publish release; implementation is blocked.', 'We plan to publish release next year.', '尚未發布 release，測試失敗', '尚未发布 release，测试失败', '計畫發布新版本', '发布新版本失败']) {
  test(`R02: text never verifies delivery: ${title}`, () => {
    const ev = evaluateMilestoneRules(title, [{ source: 'github-api', type: 'issue', title, url: 'https://example.org/1' }]);
    assert.equal(ev.passed, 0);
    assert.equal(score(ev).status, 'inconclusive');
  });
}

test('R02: issue claims cannot satisfy release; drafts, prereleases and old releases do not pass', () => {
  for (const items of [[], [{ ...release, type: 'issue' }], [{ ...release, metadata: { published: false } }]]) {
    assert.equal(evaluateMilestoneRules('', items, releaseRules).passed, 0);
  }
  assert.equal(evaluateMilestoneRules('', [release], releaseRules, { sinceIso: '2026-10-20T00:00:00Z' }).passed, 0);
  assert.equal(evaluateMilestoneRules('', [{ ...release, metadata: { published: true } }], releaseRules, { sinceIso: '2026-10-20T00:00:00Z' }).rules[0].result.semantic.verdict, 'inconclusive');
});

test('R02: merged PR, completed CI and numerical metric use structured values', () => {
  for (const [condition, type, source, metadata] of [
    [{ type: 'pull.merged' }, 'pull', 'github-api', { merged: false }],
    [{ type: 'ci.success' }, 'ci_run', 'github-actions', { status: 'failure' }],
    [{ type: 'metric.gte', field: 'memberCount', value: 1000 }, 'social_metric', 'discord-api', { memberCount: 25 }],
  ]) {
    const ev = evaluateMilestoneRules('', [{ type, source, title: 'All goals achieved 1000 success', metadata }], [{ text: 'goal', source, condition }]);
    assert.equal(ev.passed, 0);
  }
  const rule = [{ source: 'discord-api', condition: { type: 'metric.gte', field: 'memberCount', value: 1000 } }];
  assert.equal(evaluateMilestoneRules('', [{ source: 'discord-api', metadata: { memberCount: 1000 } }], rule).passed, 1);
  assert.equal(evaluateMilestoneRules('', [{ source: 'discord-api', metadata: { memberCount: '1000' } }], rule).passed, 0);
  assert.throws(() => evaluateMilestoneRules('', [], [{ condition: { type: 'bogus' } }]), /Invalid condition/);
});

test('R02: LLM cannot override structured failures or automatically pass text', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ output_text: '{"verdict":"met","confidence":99,"rationale":"claimed success"}' }) }; };
  const structured = evaluateMilestoneRules('', [], releaseRules);
  const a = await applyLlmSemanticEvaluation(structured, { apiKey: 'test', fetchImpl });
  assert.equal(calls, 0);
  assert.equal(a.ruleEval.passed, 0);
  const b = await applyLlmSemanticEvaluation(evaluateMilestoneRules('publish release', [release]), { apiKey: 'test', fetchImpl });
  assert.equal(calls, 1);
  assert.equal(b.ruleEval.passed, 0);
  assert.equal(b.ruleEval.rules[0].result.semantic.verdict, 'inconclusive');
});

test('R03: failed/partial/missing sources are inconclusive and never overwrite valid snapshots', async () => {
  const cwd = process.cwd();
  const dir = await fs.mkdtemp('/tmp/gcc-stage-a-');
  const github = getProvider('github-api'); const actions = getProvider('github-actions');
  const previous = [github.collect, actions.collect];
  const full = { items: [release], counts: { releases: 1 }, links: {}, metadata: {} };
  process.chdir(dir);
  try {
    await fs.writeFile('rules.yaml', 'rules:\n  - id: ship\n    text: Ship release\n    condition: { type: release.exists }\n');
    const options = { repo: 'stage/review', milestone: 'Ship', rulesFile: 'rules.yaml', out: 'report.md', jsonOut: 'report.json', htmlOut: 'report.html' };
    github.collect = async () => full;
    assert.equal((await runMilestoneCheck(options)).payload.status, 'met');
    const snapshotPath = path.join(dir, '.gcc-milestone/snapshots/stage_review.json');
    const snapshot = await fs.readFile(snapshotPath, 'utf8');
    github.collect = async () => { throw new Error('simulated offline'); };
    let result = await runMilestoneCheck(options);
    assert.equal(result.payload.status, 'inconclusive');
    assert.equal(result.exitCode, 2);
    assert.equal(result.payload.rules[0].result.semantic.verdict, 'inconclusive');
    assert.equal(result.payload.collection.providers['github-api'], 'failed');
    assert.equal(await fs.readFile(snapshotPath, 'utf8'), snapshot);
    assert.match(await fs.readFile('report.md', 'utf8'), /Collection: incomplete/);
    assert.match(await fs.readFile('report.html', 'utf8'), /inconclusive/);
    github.collect = async () => full;
    actions.collect = async () => { throw new Error('simulated 403'); };
    result = await runMilestoneCheck({ ...options, providers: 'github-api,github-actions' });
    assert.equal(result.payload.status, 'inconclusive');
    assert.equal(await fs.readFile(snapshotPath, 'utf8'), snapshot);
    actions.collect = async () => ({ items: [], counts: {}, links: {}, metadata: { collectionStatus: 'partial' } });
    result = await runMilestoneCheck({ ...options, providers: 'github-api,github-actions' });
    assert.equal(result.payload.collection.providers['github-actions'], 'partial');
    assert.equal(result.payload.status, 'inconclusive');
    assert.equal(await fs.readFile(snapshotPath, 'utf8'), snapshot);
    actions.collect = async () => ({ items: [], counts: {}, links: {} });
    result = await runMilestoneCheck({ ...options, providers: 'github-actions' });
    assert.deepEqual(result.payload.collection.missingSources, ['github-api']);
    assert.equal(result.payload.status, 'inconclusive');
    github.collect = async () => ({ items: [], counts: {}, links: {} });
    result = await runMilestoneCheck(options);
    assert.equal(result.payload.status, 'not_met');
    assert.equal(result.exitCode, 0);
    assert.equal(result.payload.collection.providers['github-api'], 'empty');
    assert.equal(result.payload.reviewStatus, 'not_reviewed');
  } finally { process.chdir(cwd); [github.collect, actions.collect] = previous; }
});

test('R03: provider-reported errors and missing input remain visible', async () => {
  const provider = getProvider('discord-api'); const saved = provider.collect;
  try {
    provider.collect = async () => ({ items: [], counts: {}, links: {}, metadata: { error: 'Invalid invite' } });
    const collected = await collectFromProviders(['discord-api'], { options: { discordInvite: 'valid' } });
    assert.equal(collected.statuses['discord-api'], 'failed');
    assert.equal(collected.errors.length, 1);
    const missing = await collectFromProviders(['discord-api'], { options: {} });
    assert.match(missing.errors[0].message, /Missing provider option/);
  } finally { provider.collect = saved; }
});

test('R02: GitHub provider preserves release and PR state for verified rules', async () => {
  const previousFetch = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      const releases = [
        { draft: true, prerelease: false, published_at: '2026-10-01', name: 'Draft' },
        { draft: false, prerelease: true, published_at: '2026-10-01', name: 'Beta' },
      ];
      const pulls = [{ draft: false, merged_at: null, title: 'Planned release', updated_at: '2026-10-20' }];
      return { ok: true, headers: new Headers(), json: async () => String(url).includes('/releases?') ? releases : String(url).includes('/pulls?') ? pulls : [] };
    };
    const result = await getProvider('github-api').collect({ owner: 'owner', name: 'repo' });
    assert.equal(evaluateMilestoneRules('', result.items, releaseRules).passed, 0);
    assert.equal(evaluateMilestoneRules('', result.items, [{condition:{type:'pull.merged'}}]).passed, 0);
  } finally { globalThis.fetch = previousFetch; }
});

test('R03: non-404 HTTP errors are surfaced once instead of becoming empty README/package results', async () => {
  const previousFetch = globalThis.fetch; let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return { ok:false,status:403,statusText:'Forbidden',headers:new Headers(),text:async()=> 'fixture' }; };
    for (const name of ['url-checker','npm-registry']) {
      await assert.rejects(getProvider(name).collect({owner:'owner',name:'repo'}), /HTTP 403/);
    }
    assert.equal(calls,2);
    globalThis.fetch = async () => ({ ok:false,status:404,statusText:'Not found',headers:new Headers(),text:async()=> 'fixture' });
    for (const name of ['url-checker','npm-registry']) {
      const result = await getProvider(name).collect({owner:'owner',name:'repo'});
      assert.deepEqual(result.items,[]);
    }
  } finally { globalThis.fetch = previousFetch; }
});

test('R02: unsupported condition constraints are rejected instead of silently weakened', () => {
  assert.throws(() => evaluateMilestoneRules('', [release], [{condition:{type:'release.exists',tag:'v9'}}]),/Unsupported condition field/);
  for (const [type, source, metadata] of [['pull','github-api',{merged:true}],['ci_run','github-actions',{status:'success'}]]) {
    const condition = {type:type==='pull'?'pull.merged':'ci.success'};
    assert.equal(evaluateMilestoneRules('',[{type,source,metadata}],[{condition}]).passed,1);
  }
  const rule = [{source:'github-community',condition:{type:'metric.gte',field:'stars',value:100}}];
  const result = evaluateMilestoneRules('',[{source:'github-community',metadata:{stars:25}},{source:'github-community',metadata:{login:'contributor'}}],rule);
  assert.equal(result.rules[0].result.semantic.verdict,'not_met');
});
