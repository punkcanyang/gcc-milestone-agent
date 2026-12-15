/** __ai_context__：全程使用離線來源，驗證 v3 證據、判定、重播隔離及桌面協定。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runMilestoneCheck, replayReport } from '../src/milestone-check.js';
import { getProvider } from '../src/providers/index.js';
import { verifyReport } from '../src/evidence-bundle.js';

const bridge = fileURLToPath(new URL('../src/desktop-bridge.js', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/stage-a-fetch.mjs', import.meta.url));
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const eventAt = '2026-10-01T00:00:00.000Z';
const item = { type: 'pull', source: 'github-api', url: 'https://example.org/pull/1',
  title: 'Merged docs', body: 'docs published', metadata: { merged: true, eventAt, mergedAt: eventAt } };
const options = { repo: 'qa/project', milestone: 'docs', since: eventAt, until: eventAt, out: 'test.md' };

async function setup(t) {
  const previous = process.cwd();
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-c-'));
  process.chdir(cwd);
  t.after(() => process.chdir(previous));
  t.mock.method(getProvider('github-api'), 'collect', async () => ({
    items: [item, item], counts: { pulls: 2 }, links: { pulls: [item.url] }
  }));
  t.mock.method(getProvider('github-actions'), 'collect', async () => ({
    items: [{ source: 'github-actions', type: 'ci_run', title: 'CI', url: 'https://example.org/ci',
      metadata: { eventAt, createdAt: eventAt, status: 'success' } }], counts: {}, links: {}
  }));
  return cwd;
}

test('B.1: built-in profile distinguishes required checks, honors explicit sources and rule overrides', async t => {
  await setup(t);
  const params = { ...options, profile: 'gcc-allocation' };
  const { payload: p, jsonReportPath } = await runMilestoneCheck(params);
  assert.equal(p.status, 'met');
  assert.equal(p.reviewStatus, 'not_reviewed');
  assert.deepEqual(p.requiredStats, { passed: 2, total: 2 });
  assert.deepEqual(p.ruleStats, { passed: 2, total: 10 });
  assert.deepEqual(p.providers, ['github-api', 'github-actions']);
  assert.equal((await replayReport({ replay: jsonReportPath })).payload.status, 'met');
  const explicit = await runMilestoneCheck({ ...params, providers: 'github-api' });
  assert.deepEqual(explicit.payload.collection.missingSources, ['github-actions']);
  assert.equal(explicit.exitCode, 2);
  await fs.writeFile('other.yaml', 'rules: [{condition: {type: pull.merged}}]');
  const override = await runMilestoneCheck({ ...params, rulesFile: 'other.yaml' });
  assert.equal(override.payload.profile, null);
  assert.deepEqual(override.payload.providers, ['github-api']);
  assert.equal(override.payload.ruleStats.total, 1);
});

test('C: portable archive, duplicate facts, stable references and replay with alternate rules', async t => {
  await setup(t);
  const result = await runMilestoneCheck(options);
  const p = await read(result.jsonReportPath);
  assert.equal(result.exitCode, 2);
  assert.match(result.jsonReportPath, /\.gcc-milestone[/\\]runs/);
  assert.match(await fs.readFile('test.md', 'utf8'), /❔ R1/);
  const ids = p.evidenceBundle.items.map(i => i.id);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(p.rules[0].result.evidenceIds, ids);
  assert.equal(p.evidenceBundle.items[0].eventAt, eventAt);
  assert.equal(p.evidenceBundle.items[0].observedAt, p.evidenceBundle.timings['github-api'].completedAt);
  const next = (await runMilestoneCheck(options)).payload;
  assert.notEqual(next.runId, p.runId);
  assert.equal(next.configHash, p.configHash);
  assert.equal(next.rulesHash, p.rulesHash);
  assert.deepEqual(next.rules[0].result.evidenceIds, ids);
  const snapshot = '.gcc-milestone/snapshots/qa_project.json';
  const before = await fs.readFile(snapshot);
  await fs.writeFile('rules.yaml', 'rules: [{condition: {type: pull.merged}}]');
  const copy = await replayReport({ replay: result.jsonReportPath, rulesFile: 'rules.yaml' });
  assert.equal(copy.payload.status, 'met');
  assert.equal(copy.payload.replayOf, p.runId);
  assert.equal(copy.payload.comparison.previousStatus, 'inconclusive');
  assert.equal(copy.payload.comparison.rulesChanged, true);
  assert.equal(copy.payload.evidenceHash, p.evidenceHash);
  assert.deepEqual(await fs.readFile(snapshot), before);
  await fs.writeFile('missing.yaml', 'rules: [{condition: {type: ci.success}}]');
  const missing = await replayReport({ replay: result.jsonReportPath, rulesFile: 'missing.yaml' });
  assert.equal(missing.payload.status, 'inconclusive');
  assert.deepEqual(missing.payload.collection.missingSources, ['github-actions']);
  verifyReport(await read(copy.jsonReportPath));
});

test('C: replay checks all hashes, refuses existing destinations and ignores local configuration', async t => {
  await setup(t);
  const { jsonReportPath } = await runMilestoneCheck(options);
  const original = await read(jsonReportPath);
  for (const change of [
    p => p.rules[0].text = 'changed',
    p => p.config.since = null,
    p => p.evidenceBundle.items[0].body = 'altered',
    p => p.status = 'met',
    p => p.attachments.push({ id: 'new' })
  ]) {
    const altered = structuredClone(original);
    change(altered);
    assert.throws(() => verifyReport(altered), /integrity/);
  }
  await fs.writeFile('.gcc-milestone.yaml', '--- [invalid');
  await assert.rejects(replayReport({ replay: jsonReportPath, htmlOut: 'test.md', out: 'bad.md' }), /new output/);
  await assert.rejects(fs.access('bad.md'), { code: 'ENOENT' });
  await assert.rejects(replayReport({ replay: jsonReportPath, since: '2026-01-01' }), /Unsupported/);
  const copy = await replayReport({ replay: jsonReportPath });
  assert.deepEqual(copy.payload.rules, original.rules);
  assert.equal(copy.payload.configHash, original.configHash);
});

test('C: archived LLM annotations replay without contacting the model or changing technical verdicts', async t => {
  await setup(t);
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'offline-unit-test';
  t.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    output_text: JSON.stringify({ verdict: 'met', confidence: 93, rationale: 'review' })
  }));
  const result = await runMilestoneCheck({ ...options, semanticMode: 'llm' });
  assert.equal(fetch.mock.callCount(), 1);
  const copy = await replayReport({ replay: result.jsonReportPath });
  assert.equal(copy.payload.status, 'inconclusive');
  assert.deepEqual(copy.payload.rules, result.payload.rules);
  await fs.writeFile('text.yaml', 'rules: [{text: docs, keywords: [docs]}]');
  await assert.rejects(replayReport({ replay: result.jsonReportPath, rulesFile: 'text.yaml' }), /new LLM/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('C: invalid or reversed dates stop before collection', async t => {
  await setup(t);
  for (const until of ['2026-02-30', '2026-09-30', 'invalid', '2026-10-01T01:10:00']) {
    await assert.rejects(runMilestoneCheck({ ...options, until }), /--until/);
  }
  assert.equal(getProvider('github-api').collect.mock.callCount(), 0);
});

test('C: desktop bridge exports three new files offline without creating a live phase result', async t => {
  const cwd = await setup(t);
  const { jsonReportPath, payload } = await runMilestoneCheck({ ...options, phase: { id: 'M1' } });
  const request = { version: 1, workspace: { reportsDir: path.join(cwd, 'saved') }, options: { repo: '', until: null }, replay: jsonReportPath };
  const run = () => spawnSync(process.execPath, ['--import', fixture, bridge], {
    cwd, env: { GCC_TEST_REQUEST_LOG: 'network.log', GCC_TEST_OFFLINE: '1' },
    input: JSON.stringify(request), encoding: 'utf8', timeout: 15000
  });
  const result = run();
  assert.equal(result.status, 2, result.stdout + result.stderr);
  const event = result.stdout.trim().split('\n').map(JSON.parse).find(e => e.event === 'result');
  const copy = await read(event.result.json_path);
  assert.equal(copy.phase, null);
  assert.equal(copy.config.phase.id, 'M1');
  assert.equal(copy.replayOf, payload.runId);
  assert.equal(copy.evidenceHash, payload.evidenceHash);
  assert.match(await fs.readFile(event.result.html_path, 'utf8'), /Offline replay/);
  assert.match(await fs.readFile(event.result.report_path, 'utf8'), /Offline replay/);
  request.pipeline = true;
  assert.equal(run().status, 1);
  assert.equal((await fs.readdir('saved')).length, 3);
  await assert.rejects(fs.access('network.log'), { code: 'ENOENT' });
});
// [For Future AI] 重播應保持事件觀測時間，不回寫原始報告、快照或專案分期。
