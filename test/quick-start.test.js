import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { quickOptions, plainReview } from '../src/quick-start.js';
import { discoverPlan } from '../src/discovery.js';
import { draftProposal, proposalInput, confirmPlan } from '../src/proposal.js';
import { executePlan } from '../src/execution.js';
import { replayReport } from '../src/milestone-check.js';
import { githubFixture } from './fixtures/proposal-fetch.mjs';

const root = process.cwd();
const sample = async name => JSON.parse(await fs.readFile(path.join(root, 'docs/examples/' + name + '-report.json')));
const draft = async (text = '支援 PDF 匯出') => draftProposal(await proposalInput({
  text: '# Example\nRepo: qa/demo\n## M1 2026-10-31\n- ' + text + '\n## M2\n- 全文搜尋'
}));
const context = { automaticOutputs: true };
const options = { planPhase: 'M1', confirmPlan: true };

async function setup(t, mode) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-guided-'));
  process.chdir(cwd);
  t.after(() => process.chdir(root));
  t.mock.method(globalThis, 'fetch', githubFixture(mode));
  return draft();
}

test('F/I: the offline example and its replay agree without fetching or updating snapshots', async t => {
  await setup(t);
  const demo = await sample('proposal');
  const review = plainReview(demo);
  assert.deepEqual(review.rows.map(r => r.label), ['符合條件', '未符合條件']);
  const { payload } = await replayReport({ replay: path.join(root, 'docs/examples/proposal-report.json') });
  assert.deepEqual(payload.plainReview, review);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  await assert.rejects(fs.access('.gcc-milestone'));
});

test('G: quick check accepts only a repository and uses a rolling UTC window', () => {
  const now = new Date('2026-11-01T12:34:56Z');
  for (const input of ['qa/demo', 'https://github.com/qa/demo.git', 'https://github.com/qa/demo/']) {
    assert.deepEqual(quickOptions(input, now), { repo: 'qa/demo', milestone: '近 30 天的倉庫活動',
      since: '2026-10-02T12:34:56.000Z', until: now.toISOString(), profile: 'gcc-allocation' });
  }
  for (const input of ['qa/..', 'qa/.git', 'https://github.com.evil/qa/demo', 'https://github.com/qa/demo/issues/1', 'https://evil/qa/demo', 'foo/bar?x']) {
    assert.throws(() => quickOptions(input));
  }
});

test('H: suggestions link matching code and tests, same push workflow and verified tag only', async t => {
  const plan = await setup(t);
  const before = structuredClone(plan);
  const result = await discoverPlan(plan);
  assert.deepEqual(plan, before);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.suggestions.map(s => s.id), ['D1']);
  const candidate = result.suggestions[0];
  assert.deepEqual(candidate.released, ['v1.0.0']);
  assert.deepEqual(candidate.criteria, { pr: '7', expectedSha: 'a'.repeat(40), path: 'src/export.ts',
    marker: 'exportPdf', testPath: 'test/export.test.ts', testMarker: 'exports a PDF', workflow: 'CI' });
  assert.ok(candidate.lines.every(l => l.url.endsWith('#L15')));
  assert.deepEqual(await fs.readdir('.'), []);
  assert.throws(() => confirmPlan(plan), /confirm-plan/);
  Object.assign(plan.commitments[0], candidate.criteria, { releaseTag: candidate.released[0] });
  const run = await executePlan(plan, options, context);
  assert.equal(run.payload.status, 'met');
  assert.match(await fs.readFile(run.reportPath, 'utf8'), /提案驗收摘要/);
  assert.match(await fs.readFile(run.htmlReportPath, 'utf8'), /提案驗收摘要/);
  assert.equal((await replayReport({ replay: run.jsonReportPath })).payload.status, 'met');
});

for (const mode of ['skip', 'split', 'other', 'pr', 'late', 'undated', 'diverged', 'beta', 'flags', 'moved',
  'inline', 'block', 'missing', 'patch', 'more']) {
  test('H: do not recommend unsupported evidence · ' + mode, async t => {
    const plan = await setup(t, mode);
    const { suggestions, warnings } = await discoverPlan(plan);
    const first = suggestions[0];
    if (['skip', 'split'].includes(mode)) assert.equal(first.criteria.testPath, '');
    else if (['other', 'pr', 'late', 'undated'].includes(mode)) assert.equal(first.criteria.workflow, '');
    else if (['diverged', 'beta', 'flags', 'moved'].includes(mode)) assert.deepEqual(first.released, []);
    else assert.equal(first, undefined);
    if (['missing', 'patch', 'more'].includes(mode)) assert.ok(warnings.length);
  });
}

test('H: respect manual conditions, phase, PR, due date and collection boundaries', async t => {
  const plan = await setup(t);
  assert.deepEqual((await discoverPlan(plan, { planPhase: 'M2' })).suggestions, []);
  assert.deepEqual((await discoverPlan(plan, { until: '2026-10-14' })).suggestions, []);
  await assert.rejects(discoverPlan(plan, { since: '2026-10-31', until: '2026-10-01' }));
  for (const overrides of [{ due: '2026-10-14' }, { pr: '123' }, { workflow: 'Custom' }, { path: 'file.ts', marker: 'abc' }]) {
    const custom = structuredClone(plan);
    Object.assign(custom.commitments[0], overrides);
    assert.deepEqual((await discoverPlan(custom)).suggestions, []);
  }
});

test('H: cannot promote a suggestion if its approved merge has changed', async t => {
  const plan = await setup(t);
  Object.assign(plan.commitments[0], (await discoverPlan(plan)).suggestions[0].criteria, { expectedSha: 'b'.repeat(40) });
  const { payload, exitCode } = await executePlan(plan, options, context);
  assert.equal(exitCode, 2);
  assert.equal(payload.status, 'inconclusive');
  assert.equal(payload.plainReview.rows[0].label, '待確認');
  assert.match(payload.providerErrors[0].message, /重新探索/);
});

test('I: activity, incomplete and custom reports remain distinct', async () => {
  const activity = await sample('gcc');
  assert.equal(plainReview(activity).rows.length, 2);
  assert.match(plainReview(activity).note, /無法證明特定功能/);
  activity.collection.status = 'incomplete';
  activity.rules.find(r => r.id === 'GCC-A6').result.semantic.verdict = 'inconclusive';
  assert.equal(plainReview(activity).result, '待確認');
  assert.deepEqual(plainReview(activity).rows.map(row => row.label), ['符合條件', '待確認']);
  const legacy = structuredClone(activity);
  delete legacy.rules.find(r => r.id === 'GCC-A3').condition;
  assert.equal(plainReview(legacy), null);
  assert.equal(plainReview({ ...activity, profile: null }), null);
});

test('G/H: CLI and bridge separate discovery from confirmation, AI and history', async t => {
  const plan = await setup(t);
  const spawn = (name, args, input) => spawnSync(process.execPath, [
    '--import', path.join(root, 'test/fixtures/proposal-fetch.mjs'), path.join(root, 'src', name), ...args
  ], { input, encoding: 'utf8', timeout: 15000, env: { GCC_PROPOSAL_FIXTURE: 'ok' } });
  const bridge = extra => spawn('desktop-bridge.js', [], JSON.stringify({
    version: 1, workspace: { reportsDir: path.resolve('desktop') }, plan, discover: true, ...extra
  }));
  await fs.writeFile('plan.json', JSON.stringify(plan));
  const cli = spawn('cli.js', ['--discover', 'plan.json']);
  assert.equal(cli.status, 0, cli.stderr);
  const result = bridge({});
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(JSON.parse(cli.stdout), JSON.parse(result.stdout.split('\n')[0]).result.discovery);
  for (const invalid of [{ confirmPlan: true }, { options: { semanticMode: 'llm' } }, { pipeline: true }, { replay: 'old' }]) {
    assert.equal(bridge(invalid).status, 1);
  }
  assert.equal(spawn('cli.js', ['--discover', 'plan.json', '--confirm-plan']).status, 1);
  assert.deepEqual(await fs.readdir('.'), ['plan.json']);
  const quick = spawn('cli.js', ['--quick', 'https://github.com/qa/demo']);
  assert.equal(quick.status, 0, quick.stdout + quick.stderr);
  assert.match(quick.stdout, /無法證明特定功能/);
  assert.equal((await fs.readdir('reports')).length, 3);
});

test('H: generic verbs, opposite operations and document uploads cannot use PDF export', async t => {
  await setup(t);
  for (const text of ['支援 CSV 匯出', 'PDF import', 'Export Excel', '支援 PDF 文件上傳', '文件上傳', 'export CSV']) {
    assert.deepEqual((await discoverPlan(await draft(text))).suggestions, [], text);
  }
  const docs = await discoverPlan(await draft('PDF documentation'));
  assert.equal(docs.suggestions[0].criteria.path, 'README.md');
  assert.equal((await discoverPlan(await draft('Export a report as PDF'))).suggestions[0].criteria.marker, 'exportPdf');
});

test('H: a failed CI cannot be replaced by a publishing workflow or a run with inverted times', async t => {
  const plan = await setup(t);
  const fixture = githubFixture();
  for (const mode of ['docs', 'inverted']) {
    globalThis.fetch.mock.mockImplementation(async url => {
      const response = await fixture(url);
      if (!url.includes('/actions/runs')) return response;
      const { workflow_runs: [run] } = await response.json();
      if (mode === 'inverted') run.run_started_at = '2026-10-15T10:04:00Z';
      if (mode === 'docs') run.name = 'Docs Publish';
      return Response.json({ total_count: 2, workflow_runs: [run, { ...run, id: 21, name: 'CI', conclusion: 'failure', html_url: run.html_url + '1' }] });
    });
    const result = await discoverPlan(plan);
    assert.equal(result.suggestions[0].criteria.workflow, '');
    assert.ok(result.suggestions[0].gaps.length);
  }
});

test('H: conflicting SHAs for the same PR cannot replace the reviewed merge', async t => {
  const plan = await setup(t);
  const criteria = (await discoverPlan(plan)).suggestions[0].criteria;
  Object.assign(plan.commitments[0], criteria);
  const fixture = githubFixture();
  const other = 'b'.repeat(40);
  globalThis.fetch.mock.mockImplementation(async url => {
    if (url.includes('/pulls?')) {
      const [pr] = await (await fixture(url)).json();
      return Response.json([pr, { ...pr, html_url: pr.html_url + '/', merge_commit_sha: other }]);
    }
    if (url.includes('/commits/' + other)) return Response.json({ sha: other, files: [] });
    return fixture(url);
  });
  const { payload } = await executePlan(plan, options, context);
  assert.equal(payload.status, 'inconclusive');
  assert.notEqual(payload.rules[0].result.delivery.sha, other);
});

test('G/I: a failed Actions request leaves valid merge evidence visible across formats and replay', async t => {
  await setup(t);
  const { executeSingle } = await import('../src/execution.js');
  const fixture = githubFixture();
  globalThis.fetch.mock.mockImplementation(async url => url.includes('/actions/runs')
    ? Response.json({}, { status: 403 }) : fixture(url));
  const run = await executeSingle(quickOptions('qa/demo', new Date('2026-11-01')), {}, context);
  assert.equal(run.payload.status, 'inconclusive');
  assert.deepEqual(run.payload.plainReview.rows.map(r => r.label), ['符合條件', '待確認']);
  for (const file of [run.reportPath, run.htmlReportPath]) {
    assert.match(await fs.readFile(file, 'utf8'), /符合條件 1 項.*待確認 1 項/);
  }
  assert.deepEqual((await replayReport({ replay: run.jsonReportPath })).payload.plainReview, run.payload.plainReview);
});

test('H: latest same-name workflow needs an unambiguous success at discovery and verification', async t => {
  const plan = await setup(t);
  const fixture = githubFixture();
  const pinned = structuredClone(plan);
  Object.assign(pinned.commitments[0], (await discoverPlan(plan)).suggestions[0].criteria);
  for (const [time, expected] of [['10:04', 'met'], ['10:05', 'inconclusive'], ['10:06', 'inconclusive']]) {
    globalThis.fetch.mock.mockImplementation(async url => {
      const response = await fixture(url);
      if (!url.includes('/actions/runs')) return response;
      const { workflow_runs: [success] } = await response.json();
      const created = '2026-10-15T' + time + ':00Z';
      const failure = { ...success, id: 17, html_url: success.html_url + '2',
        conclusion: 'failure', created_at: created, updated_at: created };
      return Response.json({ total_count: 2, workflow_runs: [success, failure] });
    });
    assert.equal((await discoverPlan(plan)).suggestions[0].criteria.workflow, expected === 'met' ? 'CI' : '');
    const result = await executePlan(pinned, options, context);
    assert.equal(result.payload.status, expected);
    assert.equal((await replayReport({ replay: result.jsonReportPath })).payload.status, expected);
  }
});
