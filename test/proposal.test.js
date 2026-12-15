import { pdfBytes } from './fixtures/proposal-pdf.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { proposalInput, draftProposal, confirmPlan } from '../src/proposal.js';
import { executePlan } from '../src/execution.js';
import { replayReport } from '../src/milestone-check.js';
import { changedFile } from '../src/delivery-evidence.js';
import { githubFixture } from './fixtures/proposal-fetch.mjs';

const root = process.cwd();
const text = '# Demo\nRepo: qa/demo\n## M1 · 2026-10-31 · 100 USDC\n- Export PDF\n## M2\n- Search';
const draft = async () => draftProposal(await proposalInput({ text }));
const checks = { path: 'src/export.ts', marker: 'exportPdf', testPath: 'test/export.test.ts',
  testMarker: 'exports a PDF', workflow: 'CI', releaseTag: 'v1.0.0' };
const confirmed = { planPhase: 'M1', confirmPlan: true };
const context = { automaticOutputs: true };

async function setup(t, mode) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-plan-'));
  process.chdir(cwd);
  t.after(() => process.chdir(root));
  t.mock.method(globalThis, 'fetch', githubFixture(mode));
  const plan = await draft();
  Object.assign(plan.commitments[0], checks);
  return plan;
}

test('D: local extraction preserves source, stage, amount and due date', async () => {
  const plan = await draft();
  assert.equal(plan.project, 'Demo');
  assert.equal(plan.repo, 'qa/demo');
  assert.deepEqual(plan.commitments.map(c => [c.phase, c.due, c.amount, c.quote]), [
    ['M1', '2026-10-31', '100 USDC', '- Export PDF'], ['M2', '', '', '- Search']
  ]);
  assert.equal(confirmPlan(plan, confirmed).commitments.length, 1);
  assert.throws(() => confirmPlan(plan), /confirm-plan/);
  assert.throws(() => confirmPlan(plan, { ...confirmed, planPhase: 'M10' }), /Unknown/);
  plan.commitments[0].due = '2026-02-30';
  assert.throws(() => confirmPlan(plan, confirmed), /due/);
  plan.source.text += 'changed';
  assert.throws(() => confirmPlan(plan, confirmed), /hash/);
});

test('D: GitHub Issue and authenticated Discussion are separate from implementation repo', async t => {
  t.mock.method(globalThis, 'fetch', githubFixture());
  const old = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test';
  try {
    for (const kind of ['issues', 'discussions']) {
      const input = await proposalInput({ url: `https://github.com/grants/board/${kind}/123#body` });
      assert.equal((await draftProposal(input)).repo, 'qa/demo');
    }
    for (const url of ['https://example.org/issues/2', 'https://github.com/qa/demo/pull/1', 'https://github.com/qa/../issues/1']) {
      await assert.rejects(proposalInput({ url }), /Expected/);
    }
  } finally { if (old === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = old; }
});

test('D: real PDF text is extracted locally, malformed data rejected', async () => {
  const source = await proposalInput({ pdf: pdfBytes(), name: 'demo.pdf' });
  assert.match(source.text, /Deliver PDF export/);
  await assert.rejects(proposalInput({ pdf: Buffer.from('fake') }), /PDF/);
});

test('D: ungrounded AI commitments are rejected, explicit mode only', async t => {
  const old = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test';
  try {
    const input = await proposalInput({ text });
    let quote = 'fabricated';
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ output_text: JSON.stringify({
      project: 'Demo', commitments: [{ quote, text: 'Export PDF' }]
    }) }));
    await draftProposal(input);
    assert.equal(fetch.mock.callCount(), 0);
    await assert.rejects(draftProposal(input, { semanticMode: 'llm' }), /ungrounded/);
    quote = 'Export PDF';
    assert.equal((await draftProposal(input, { semanticMode: 'llm' })).commitments[0].quote, quote);
  } finally { if (old === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old; }
});

test('E: trace implementation, tests, push CI and release to one merge, replay offline', async t => {
  const plan = await setup(t);
  const run = await executePlan(plan, confirmed, context);
  assert.equal(run.payload.status, 'met', JSON.stringify(run.payload.providerErrors));
  const rule = run.payload.rules[0];
  assert.equal(rule.result.delivery.pr, 7);
  assert.equal(rule.result.evidenceIds.length, 3);
  assert.ok(rule.result.semantic.citedUrls.some(url => url.endsWith('/src/export.ts#L15')));
  assert.ok(rule.result.semantic.citedUrls.some(url => url.endsWith('/test/export.test.ts#L15')));
  assert.match(await fs.readFile(run.htmlReportPath, 'utf8'), /Proposal review/);
  assert.match(await fs.readFile(run.reportPath, 'utf8'), /100 USDC/);
  const before = globalThis.fetch.mock.callCount();
  const copy = await replayReport({ replay: run.jsonReportPath });
  assert.deepEqual(copy.payload.rules, JSON.parse(JSON.stringify(run.payload.rules)));
  assert.equal(globalThis.fetch.mock.callCount(), before);
  await assert.rejects(replayReport({ replay: run.jsonReportPath, rulesFile: 'other.yaml' }), /Cannot replace/);
});

for (const [mode, status] of Object.entries({
  other: 'partially_met', pr: 'partially_met', diverged: 'partially_met', beta: 'partially_met',
  split: 'partially_met', patch: 'inconclusive', more: 'inconclusive', missing: 'inconclusive',
  comment: 'not_met', space: 'not_met', inline: 'not_met', block: 'not_met', skip: 'partially_met',
  late: 'inconclusive', undated: 'inconclusive', flags: 'inconclusive', moved: 'inconclusive'
})) test('E: ' + mode + ' cannot establish complete delivery', async t => {
  const plan = await setup(t, mode);
  const run = await executePlan(plan, confirmed, context);
  assert.equal(run.payload.status, status);
  assert.ok(run.payload.rules[0].result.delivery.gaps.length > 0);
  const { requests, reviewer, text } = run.payload.followUp;
  if (status === 'inconclusive') {
    assert.equal(text, '');
    assert.equal(reviewer.length, 1);
    assert.equal(run.exitCode, 2);
    await assert.rejects(fs.access('.gcc-milestone/snapshots/qa_demo.json'));
  } else {
    assert.deepEqual(requests.map(row => row.id), ['D1']);
    assert.match(text, /Export PDF/);
    assert.equal(reviewer.length, 0);
  }
});

test('E: same activity cannot prove unrelated search, expired or unspecified promises', async t => {
  const plan = await setup(t);
  assert.equal((await executePlan(plan, { confirmPlan: true }, context)).payload.status, 'inconclusive');
  Object.assign(plan.commitments[1], checks, { path: 'src/search.ts', marker: 'fullTextSearch' });
  const run = await executePlan(plan, { confirmPlan: true }, context);
  assert.deepEqual(run.payload.rules.map(r => r.result.semantic.verdict), ['met', 'not_met']);
  assert.equal(run.payload.status, 'partially_met');
  plan.commitments[0].due = '2026-10-14';
  assert.equal((await executePlan(plan, confirmed, context)).payload.status, 'not_met');
});

test('E: docs use their own path and additions, not code or CI', async t => {
  const plan = await setup(t);
  Object.assign(plan.commitments[1], { path: 'README.md', marker: 'make pdf' });
  assert.equal((await executePlan(plan, { confirmPlan: true }, context)).payload.status, 'met');
});

test('E: advisory AI cannot promote an item, invent line indices or run on replay', async t => {
  const plan = await setup(t);
  const old = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test';
  try {
    let index = 0, calls = 0;
    globalThis.fetch.mock.mockImplementation(async url => {
      if (!url.startsWith('https://api.openai.com/')) return githubFixture()(url);
      calls++;
      return Response.json({ output_text: JSON.stringify({ notes: [{ id: 'D2', index, note: 'Consider this line' }] }) });
    });
    const options = { confirmPlan: true, semanticMode: 'llm' };
    const run = await executePlan(plan, options, context);
    assert.equal(run.payload.status, 'inconclusive');
    assert.equal(run.payload.rules[1].result.delivery.notes.length, 1);
    await replayReport({ replay: run.jsonReportPath });
    assert.equal(calls, 1);
    index = 999;
    await assert.rejects(executePlan(plan, options, context), /Invalid model citation/);
  } finally { if (old === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old; }
});

test('D/E: CLI and desktop bridge use the same confirmation and report engine', async t => {
  const plan = await setup(t);
  const spawn = (name, args, input) => spawnSync(process.execPath, [
    '--import', path.join(root, 'test/fixtures/proposal-fetch.mjs'), path.join(root, 'src', name), ...args
  ], { input, encoding: 'utf8', timeout: 20000, env: { GCC_PROPOSAL_FIXTURE: 'ok' } });
  const bridge = request => spawn('desktop-bridge.js', [], JSON.stringify({
    version: 1, workspace: { reportsDir: path.resolve('desktop') }, ...request
  }));
  const cli = spawn('cli.js', ['--proposal', '-'], text);
  assert.equal(cli.status, 0, cli.stderr);
  const imported = bridge({ proposal: { text } });
  assert.deepEqual(JSON.parse(imported.stdout.split('\n')[0]).result.draft, JSON.parse(cli.stdout));
  await fs.writeFile('plan.json', JSON.stringify(plan));
  assert.equal(spawn('cli.js', ['--plan', 'plan.json']).status, 1);
  assert.equal(bridge({ plan }).status, 1);
  const request = bridge({ plan, ...confirmed });
  assert.equal(request.status, 0, request.stdout + request.stderr);
  assert.equal(JSON.parse(request.stdout.split('\n')[0]).result.status, 'met');
  assert.equal(spawn('cli.js', ['--plan', 'plan.json', '--confirm-plan', '--plan-phase', 'M1']).status, 0);
});

test('D: Markdown table stages and budgets stay on their source row', async () => {
  const table = '# Demo\n| 期別 | 交付成果 | 期限 | 預算 |\n|---|---|---|---|\n| M1 | PDF | 2026-10-31 | 500 USDC |\n| M2 | 搜尋 | 2026-11-30 | 700 USDC |';
  const p = await draftProposal(await proposalInput({ text: table }));
  assert.deepEqual(p.commitments.map(c => [c.phase, c.text, c.amount, c.due]), [
    ['M1', 'PDF', '500 USDC', '2026-10-31'], ['M2', '搜尋', '700 USDC', '2026-11-30']
  ]);
});

test('D: plain text inline promises and mixed phase headers keep separate terms', async () => {
  const source = await proposalInput({ text: 'M1: Export PDF (100 USDC, 2026-10-31)\nM2: Search (200 USDC, 2026-11-30)' });
  const mixed = await proposalInput({ text: '## M1 2026-10-31 USDC 1,000\n- Export PDF\n## Phase 2 · 2026-11-30 · 200 USDC\n- Search\n## Team\n- Alice' });
  for (const input of [source, mixed]) {
    const p = await draftProposal(input);
    assert.deepEqual(p.commitments.map(c => [c.phase, c.amount, c.due]), [
      ['M1', input === source ? '100 USDC' : 'USDC 1,000', '2026-10-31'], ['M2', '200 USDC', '2026-11-30']
    ]);
  }
});

test('D/E: a table start date and a late metadata line cannot invert delivery', async t => {
  await setup(t);
  for (const [content, expected] of [
    ['|期別|交付內容|起始日|期限|預算|\n|M1|Export PDF|2026-01-01|2026-10-31|100 USDC|', 'met'],
    ['## M1\n- Export PDF\nAmount: 100 USDC\nDue: 2026-10-14', 'not_met']
  ]) {
    const plan = await draftProposal(await proposalInput({ text: '# Demo\nRepo: qa/demo\n' + content }));
    assert.equal(plan.commitments[0].amount, '100 USDC');
    Object.assign(plan.commitments[0], checks);
    assert.equal((await executePlan(plan, confirmed, context)).payload.status, expected);
  }
});

test('E: code in docs still needs tests and a fixture is not a test', () => {
  for (const [filename, kind] of Object.entries({
    'docs/export.ts': 'code', 'src/latest.ts': 'code', 'tests/fixtures/expected.json': 'other',
    'tests/fixtures/example.ts': 'other', 'src/ExportTest.java': 'test', 'docs/guide.md': 'docs'
  })) assert.equal(changedFile({ filename, additions: 0 }).kind, kind);
});

test('E: global end date applies to completed runs even with a later individual deadline', async t => {
  const plan = await setup(t, 'late');
  Object.assign(plan.commitments[0], { due: '2026-12-31' });
  const run = await executePlan(plan, { ...confirmed, until: '2026-10-31' }, context);
  assert.equal(run.payload.status, 'inconclusive');
  assert.match(run.payload.rules[0].result.semantic.rationale, /CI/);
  assert.equal((await replayReport({ replay: run.jsonReportPath })).payload.status, 'inconclusive');
});

test('D: nested headings and Due date preserve the deadline of the parent phase', async t => {
  await setup(t);
  for (const content of ['## M1 2026-10-14\n### API\n- Export PDF', '## M1\n- Export PDF\nDue date: 2026-10-14']) {
    const plan = await draftProposal(await proposalInput({ text: '# Demo\nRepo: qa/demo\n' + content }));
    assert.equal(plan.commitments.length, 1);
    Object.assign(plan.commitments[0], checks);
    assert.equal((await executePlan(plan, confirmed, context)).payload.status, 'not_met');
  }
});

test('E: distinguish active test names from skipped calls, empty bodies and string literals', () => {
  const lines = (values, filename = 'test/export.test.ts') => changedFile({
    filename, additions: values.length, patch: '@@ -0,0 +1,' + values.length + ' @@\n+' + values.join('\n+')
  }).lines.map(row => row.matchText ?? row.text).join('\n');
  assert.doesNotMatch(lines(['test.skip(', "'exports a PDF',", 'checkPdf);']), /exports a PDF/);
  assert.doesNotMatch(lines(["const description = 'exports a PDF';"]), /exports a PDF/);
  assert.doesNotMatch(lines(["test('exports a PDF', () => {});"]), /exports a PDF/);
  assert.doesNotMatch(lines(['const doc = `', 'exportPdf()', '`;'], 'src/export.ts'), /exportPdf/);
  assert.match(lines(["test('exports a PDF, do not skip existing files', checkPdf);"]), /exports a PDF/);
  assert.match(lines(['test(', "'exports a PDF',", 'checkPdf);']), /exports a PDF/);
});
