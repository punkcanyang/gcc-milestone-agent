import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertDistinctOutputs, prepareExecution } from '../src/execution.js';
import { detectDependencyWarnings } from '../src/phase-reports.js';
import { sealReport } from '../src/evidence-bundle.js';

const temporary = () => fs.mkdtemp(path.join(os.tmpdir(), 'gcc-b1-routing-'));
const projects = [{ repo: 'owner/one' }, { repo: 'owner/two' }];

async function batch(cwd, config, args = []) {
  await fs.writeFile(path.join(cwd, 'batch.yaml'), JSON.stringify({ projects, milestone: 'Ship', ...config }));
  return spawnSync(process.execPath, [
    '--import', path.resolve('test/fixtures/stage-a-fetch.mjs'), path.resolve('src/cli.js'),
    '--batch', 'batch.yaml', ...args
  ], {
    cwd, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', OPENAI_API_KEY: '', GCC_TEST_REQUEST_LOG: 'requests.log' }
  });
}

test('batch rejects shared CLI, batch and inherited global paths before collection or writes', async () => {
  const dir = await temporary();
  const existing = path.join(dir, 'shared');
  await fs.writeFile(existing, 'original');
  const runs = [
    await batch(dir, {}, ['--html-out', 'shared']),
    await batch(dir, { out: 'shared' })
  ];
  await fs.writeFile(path.join(dir, '.gcc-milestone.yaml'), 'jsonOut: shared');
  runs.push(await batch(dir, {}));
  for (const result of runs) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Output path collision/);
  }
  assert.equal(await fs.readFile(existing, 'utf8'), 'original');
  await assert.rejects(fs.access(path.join(dir, 'requests.log')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(dir, 'reports')), { code: 'ENOENT' });
});

test('batch detects collisions across formats, relative aliases and dashboard destination', async () => {
  const dir = await temporary();
  const collision = await batch(dir, { projects: [
    { ...projects[0], htmlOut: 'files/../same' },
    { ...projects[1], jsonOut: path.join(dir, 'same') }
  ] });
  const dashboard = await batch(dir, { reportsDir: 'results', projects: [{ ...projects[0], out: 'results/index.html' }] });
  for (const result of [collision, dashboard]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Output path collision/);
  }
  assert.match(dashboard.stderr, /dashboard/);
  await assert.rejects(fs.access(path.join(dir, 'requests.log')), { code: 'ENOENT' });
});

test('batch accepts distinct project overrides and resolves dashboard under global reportsDir', async () => {
  const dir = await temporary();
  await fs.writeFile(path.join(dir, '.gcc-milestone.yaml'), 'reportsDir: results');
  const result = await batch(dir, {
    jsonOut: 'one.json',
    projects: [projects[0], { ...projects[1], jsonOut: 'two.json' }]
  });
  assert.equal(result.status, 2, result.stderr);
  for (const { repo } of projects) {
    const payload = JSON.parse(await fs.readFile(path.join(dir, repo.split('/')[1] + '.json'), 'utf8'));
    assert.equal(payload.repo, repo);
  }
  const dashboard = await fs.readFile(path.join(dir, 'results/index.html'), 'utf8');
  assert.match(dashboard, /owner\/one/);
  assert.match(dashboard, /owner\/two/);
});

test('single execution rejects aliases of the same file across report formats', async () => {
  const cwd = await temporary();
  const config = { ...projects[0], milestone: 'Ship' };
  await assert.rejects(prepareExecution({ jsonOut: './report.md' }, config, { cwd }), /Output path collision/);
  await fs.writeFile(path.join(cwd, 'a'), 'original');
  await fs.link(path.join(cwd, 'a'), path.join(cwd, 'b'));
  await assert.rejects(prepareExecution({ out: 'a', htmlOut: 'b' }, config, { cwd }), /Output path collision/);
  await fs.mkdir(path.join(cwd, 'real'));
  await fs.symlink(path.join(cwd, 'real'), path.join(cwd, 'alias'), 'junction');
  await assert.rejects(assertDistinctOutputs([
    { out: path.join(cwd, 'real/new/file') },
    { out: path.join(cwd, 'alias/new/file') }
  ]), /Output path collision/);
});

test('strict dependencies accept only known schema and decision pairs with complete data', async () => {
  const reportsDir = await temporary();
  const repo = 'owner/one';
  const options = { repo, reportsDir, phase: { id: 'B', dependsOn: ['A'] }, requireMet: true };
  const old = { repo, generatedAt: '2026-10-01T00:00:00Z', phase: { id: 'A' }, status: 'met' };
  const v2 = { ...old, schemaVersion: 2, decisionVersion: 'required-structured-v1',
    providers: ['github-api'], collection: { status: 'complete', providers: { 'github-api': 'complete' } },
    rules: [{ source: 'github-api', condition: { type: 'release.exists' }, result: {
      passed: true, verification: 'structured', semantic: { verdict: 'met' }
    } }]
  };
  const v3 = { ...v2, runId: 'run-id' };
  sealReport(v3, { version: 1, runId: v3.runId, items: [] }, { repo });
  const save = payload => fs.writeFile(path.join(reportsDir, 'a.json'), JSON.stringify(payload));
  for (const payload of [v2, v3]) {
    await save(payload);
    assert.deepEqual(await detectDependencyWarnings(options), []);
  }
  await save({ ...v3, score: 99 });
  assert.match((await detectDependencyWarnings(options))[0], /invalid evidence bundle.*integrity/i);
  assert.deepEqual(await detectDependencyWarnings({ ...options, requireMet: false }), []);
  for (const payload of [
    { ...old, rulePassRate: 0 },
    { ...v2, schemaVersion: 3 },
    { ...v3, schemaVersion: 4 },
    { ...v2, collection: undefined },
    { ...v2, collection: { status: 'incomplete' } },
    { ...v2, collection: { status: 'complete', missingSources: ['github-api'] } },
    { ...v2, collection: { status: 'complete', providers: { 'github-api': 'partial' } } },
    { ...v2, providers: ['github-actions'] },
    { ...v2, rules: [] },
    { ...v2, providerErrors: [{ provider: 'github-api', message: 'failure' }] },
    { ...v2, rules: [{ ...v2.rules[0], required: false }] }
  ]) {
    await save(payload);
    assert.equal((await detectDependencyWarnings(options)).length, 1, JSON.stringify(payload));
    assert.deepEqual(await detectDependencyWarnings({ ...options, requireMet: false }), []);
  }
  await save({ ...v2, replayOf: 'run-id' });
  assert.equal((await detectDependencyWarnings(options)).length, 1);
  assert.equal((await detectDependencyWarnings({ ...options, requireMet: false })).length, 1);
  await save(v3);
  await fs.writeFile(path.join(reportsDir, 'newer.json'), JSON.stringify({ ...old, generatedAt: '2026-11-01T00:00:00Z' }));
  await assert.rejects(prepareExecution({ phase: 'B', reportsDir }, {
    repo, milestone: 'Ship', dependencyPolicy: 'require-met', milestones: [{ id: 'A' }, options.phase]
  }), /blocked.*unsupported schemaVersion/);
});
