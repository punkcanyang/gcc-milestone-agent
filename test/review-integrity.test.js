/** __ai_context__：離線重現日期、分頁、跨期輸出與批次預檢的驗收邊界。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runMilestoneCheck } from '../src/milestone-check.js';
import { collectFromProviders } from '../src/providers/index.js';
import { collectPages } from '../src/providers/github-pagination.js';
import { loadConfig } from '../src/config-loader.js';

const root = process.cwd();
const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'gcc-review-'));
const cli = (cwd, args, request) => spawnSync(process.execPath, [
  '--import', path.join(root, 'test/fixtures/stage-a-fetch.mjs'),
  path.join(root, request ? 'src/desktop-bridge.js' : 'src/cli.js'), ...args
], {
  cwd, encoding: 'utf8', timeout: 15000, input: JSON.stringify(request),
  env: { GCC_TEST_REQUEST_LOG: 'requests.log' }
});
const missing = file => assert.rejects(fs.access(file), { code: 'ENOENT' });
const repo = 'qa/repo';
const base = 'repo: qa/repo\nmilestone: September\nrulesFile: rules.yml\n';
const release = 'rules: [{ condition: { type: release.exists } }]';

test('unquoted and quoted invalid dates fail before collection in CLI, phase, batch and desktop', async () => {
  const cwd = await temp();
  const date = 'until: 2026-09-31';
  await fs.writeFile(path.join(cwd, 'rules.yml'), release);
  for (const [args, yaml, request] of [
    [['--until', '2026-09-31'], ''],
    [[], 'until: "2026-09-31"'],
    [[], date],
    [[], 'since: 2026-02-29'],
    [[], 'since: 2026-01-01T01:00:00'],
    [['--phase', 'M1'], 'milestones:\n  - id: M1\n    ' + date],
    [['--batch', '.gcc-milestone.yaml'], 'projects:\n  - repo: qa/repo\n    ' + date],
    [[], '', { version: 1, workspace: { reportsDir: cwd }, project: {
      repo, configYaml: base + date, phases: [{ phase_id: 'M1', title: 'Ship' }]
    }, options: { phase: 'M1' } }]
  ]) {
    await fs.writeFile(path.join(cwd, '.gcc-milestone.yaml'), base + yaml);
    const result = cli(cwd, args, request);
    assert.equal(result.status, 1, yaml + result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /Invalid --(since|until) date/);
    await missing(path.join(cwd, 'requests.log'));
  }
});

test('YAML dates preserve offsets and leap days alongside typed values and merge keys', async () => {
  const cwd = await temp();
  await fs.writeFile(path.join(cwd, '.gcc-milestone.yaml'), [
    'defaults: &dates {since: 2024-02-29, until: 2024-03-01T01:00:00+08:00}',
    '<<: *dates', 'value: 42', 'enabled: false'
  ].join('\n'));
  const config = loadConfig(cwd);
  assert.equal(config.since, '2024-02-29');
  assert.equal(config.until, '2024-03-01T01:00:00+08:00');
  assert.equal(config.value, 42);
  assert.equal(config.enabled, false);
});

test('repeated contributors cannot meet a threshold or update snapshots', async t => {
  const cwd = await temp();
  process.chdir(cwd);
  t.after(() => process.chdir(root));
  await fs.writeFile('rule.yml', 'rules: [{source: github-community, condition: {type: metric.gte, field: contributorCount, value: 101}}]');
  let last = 100;
  t.mock.method(globalThis, 'fetch', async url => {
    if (!url.includes('/contributors?')) return Response.json({ stargazers_count: 1 });
    if (url.includes('&page=2')) return Response.json([{ id: last, login: 'last' }]);
    return Response.json(Array.from({ length: 100 }, (_, i) => ({ id: i + 1, login: 'user' + i })),
      { headers: { link: '<' + url + '&page=2>; rel="next"' } });
  });
  const opts = { repo, milestone: '101 people', providers: 'github-community', rulesFile: 'rule.yml' };
  const { payload, exitCode } = await runMilestoneCheck(opts);
  assert.equal(exitCode, 2);
  assert.equal(payload.status, 'inconclusive');
  assert.equal(payload.collection.providers['github-community'], 'partial');
  assert.equal(payload.providerMeta['github-community'].contributorCount, 100);
  await missing('.gcc-milestone/snapshots/qa_repo.json');
  last = 101;
  assert.equal((await runMilestoneCheck(opts)).payload.status, 'met');
  await fs.access('.gcc-milestone/snapshots/qa_repo.json');
});

test('CI rejects excess rows and inconsistent totals, but allows legitimate time cutoffs', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    total_count: 1, workflow_runs: [{ id: 1 }, { id: 2 }]
  }));
  const result = await collectFromProviders(['github-actions'], { owner: 'qa', name: 'repo' });
  assert.equal(result.statuses['github-actions'], 'partial');
  const changed = await collectPages(1, async i => ({ total: i === 1 ? 2 : 1, data: [{ id: i }], next: i === 1 ? 2 : null }), { resourceName: 'runs' });
  assert.equal(changed.info.truncated, true);
  const early = await collectPages(1, async () => ({ total: 20, data: [{ id: 1 }], next: 2 }),
    { resourceName: 'discussions', sinceIso: '2026-02-01', updatedAt: () => '2026-01-01T00:00:00Z' });
  assert.equal(early.info.truncated, false);
  assert.equal(early.info.stoppedAtSince, true);
});

test('failed Markdown, HTML, snapshot or custom JSON must not unblock strict phase dependencies', async () => {
  for (const output of ['--out', '--html-out', '--json-out', 'snapshot']) {
    const cwd = await temp();
    await fs.writeFile(path.join(cwd, 'rules.yml'), release);
    await fs.writeFile(path.join(cwd, '.gcc-milestone.yaml'), base +
      'dependencyPolicy: require-met\nmilestones: [{id: M1}, {id: M2, dependsOn: [M1]}]');
    await fs.mkdir(path.join(cwd, 'reports'));
    const blocker = output === 'snapshot' ? '.gcc-milestone/snapshots/qa_repo.json' : 'directory';
    await fs.mkdir(path.join(cwd, blocker), { recursive: true });
    const args = output === 'snapshot' ? [] : [output, blocker];
    if (output !== '--json-out') args.push('--json-out', 'reports/also.json');
    assert.equal(cli(cwd, ['--phase', 'M1', ...args]).status, 1);
    const next = cli(cwd, ['--phase', 'M2']);
    assert.equal(next.status, 1, output + next.stdout);
    assert.match(next.stderr, /Phase M2 blocked.*no prior result/);
  }
});

test('a custom copy in reportsDir cannot stand in for a missing official archive', async t => {
  const cwd = await temp();
  process.chdir(cwd);
  t.after(() => process.chdir(root));
  await fs.writeFile('rules.yml', release);
  await fs.mkdir('reports');
  await fs.writeFile('reports/official.json', 'existing');
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.includes('/releases?')
    ? [{ published_at: '2026-10-01T00:00:00Z', name: 'v1' }] : []));
  await assert.rejects(runMilestoneCheck({
    repo, milestone: 'Ship', phase: { id: 'M1' }, rulesFile: 'rules.yml',
    jsonOut: 'reports/export.json', phaseJsonOut: 'reports/official.json'
  }), { code: 'EEXIST' });
  assert.equal(await fs.readFile('reports/official.json', 'utf8'), 'existing');
  assert.equal(JSON.parse(await fs.readFile('reports/export.json', 'utf8')).status, 'met');
  await fs.writeFile('.gcc-milestone.yaml', base +
    'dependencyPolicy: require-met\nmilestones: [{id: M1}, {id: M2, dependsOn: [M1]}]');
  const next = cli(cwd, ['--phase', 'M2']);
  assert.equal(next.status, 1);
  assert.match(next.stderr, /Phase M2 blocked.*no prior result/);
});

test('batch reserves snapshot and parent paths before any request or output', async () => {
  for (const [first, second] of [
    [{ jsonOut: '.gcc-milestone/snapshots/qa_two.json' }, {}],
    [{ out: 'result' }, { jsonOut: 'result/two.json' }],
    [{ jsonOut: 'result/one.json' }, { out: 'result' }],
    [{ out: 'reports/index.html/one.md' }, {}],
    [{ out: 'reports' }, {}],
    [{ out: 'result' }, { reportsDir: 'result' }],
    [{ reportsDir: 'result' }, { out: 'result' }],
    [{ reportsDir: 'reports/index.html' }, {}],
    [{}, { reportsDir: '.gcc-milestone/snapshots/qa_one.json' }]
  ]) {
    const cwd = await temp();
    await fs.writeFile(path.join(cwd, 'batch.yml'), JSON.stringify({
      milestone: 'Ship', projects: [{ repo: 'qa/one', ...first }, { repo: 'qa/two', ...second }]
    }));
    const result = cli(cwd, ['--batch', 'batch.yml']);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /Output path collision/);
    assert.deepEqual(await fs.readdir(cwd), ['batch.yml']);
  }
});

test('a later update cannot turn an unknown merge into a definite rejection or pass', async t => {
  const cwd = await temp();
  process.chdir(cwd);
  t.after(() => process.chdir(root));
  await fs.writeFile('pull.yml', 'rules: [{condition: {type: pull.merged}}]');
  const options = { repo, milestone: 'Merged', rulesFile: 'pull.yml', since: '2026-03-01', until: '2026-03-02' };
  const pull = { state: 'closed', updated_at: '2026-03-04T01:00:00Z' };
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.includes('/pulls?') ? [pull] : []));
  for (const value of [undefined, 'invalid', '2026-03-02', '2026-02-29T10:00:00Z', '2026-03-01T24:00:00Z', '2026-03-02T00:00:00.0001Z']) {
    pull.merged_at = value;
    const result = await runMilestoneCheck(options);
    assert.equal(result.payload.status, 'inconclusive', String(value));
    assert.equal(result.exitCode, 2);
    await missing('.gcc-milestone/snapshots/qa_repo.json');
  }
  pull.merged_at = 'invalid';
  for (const updated of ['2026-02-29T12:00:00Z', '2026-03-01']) {
    pull.updated_at = updated;
    const invalid = await runMilestoneCheck({ ...options, since: '2026-03-01T15:00:00Z' });
    assert.equal(invalid.payload.status, 'inconclusive');
    await missing('.gcc-milestone/snapshots/qa_repo.json');
  }
  pull.updated_at = '2026-03-04T01:00:00Z';
  pull.merged_at = null;
  assert.equal((await runMilestoneCheck(options)).payload.status, 'not_met');
  pull.merged_at = '2026-03-01T10:00:00Z';
  assert.equal((await runMilestoneCheck(options)).payload.status, 'met');
});

test('contributors are still recognized if the second page omits the numeric ID', async () => {
  const { data, info } = await collectPages(1, async page => page === 1
    ? { data: [{ id: 1, login: 'Demo' }], next: 2 }
    : { data: [{ login: 'demo' }] }, { resourceName: 'contributors' });
  assert.equal(data.length, 1);
  assert.equal(info.duplicates, 1);
  assert.equal(info.truncated, true);
});

test('custom outputs cannot replace the latest failed phase and expose an older pass', async () => {
  const cwd = await temp();
  await fs.writeFile(path.join(cwd, 'rules.yml'), release);
  await fs.writeFile(path.join(cwd, '.gcc-milestone.yaml'), base +
    'dependencyPolicy: require-met\nmilestones: [{id: M1}, {id: M2, dependsOn: [M1]}]');
  const phase = ['--phase', 'M1'];
  assert.match(cli(cwd, phase).stdout, /\[met\]/);
  assert.match(cli(cwd, [...phase, '--until', '2026-09-30']).stdout, /\[not_met\]/);
  const folder = path.join(cwd, 'reports');
  const files = (await fs.readdir(folder)).filter(name => name.endsWith('.json'));
  const records = await Promise.all(files.map(file => fs.readFile(path.join(folder, file), 'utf8')));
  const latest = records.find(text => JSON.parse(text).status === 'not_met');
  const target = path.join(folder, JSON.parse(latest).phaseArchive);
  for (const flag of ['--json-out', '--html-out', '--out']) {
    const overwrite = cli(cwd, [...phase, flag, target]);
    assert.equal(overwrite.status, 1);
    assert.match(overwrite.stderr, /Cannot overwrite a phase report/);
    assert.equal(await fs.readFile(target, 'utf8'), latest);
  }
  const snapshot = path.join(cwd, '.gcc-milestone/snapshots/qa_repo.json');
  await fs.rename(snapshot, snapshot + '.old');
  await fs.link(target, snapshot);
  assert.match(cli(cwd, []).stderr, /Cannot overwrite a phase report/);
  await fs.link(target, path.join(folder, 'index.html'));
  await fs.writeFile(path.join(cwd, 'batch.yml'), 'projects: [{repo: qa/other}]');
  assert.match(cli(cwd, ['--batch', 'batch.yml']).stderr, /Cannot overwrite a phase report/);
  assert.equal(await fs.readFile(target, 'utf8'), latest);
  assert.match(cli(cwd, ['--phase', 'M2']).stderr, /Phase M2 blocked.*not_met/);
});
