/** __ai_context__：用實際前端與 Node bridge 驗證提案操作。Tauri IPC 與 GitHub 回應由本機模擬。 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = path.resolve(process.argv[2] || path.join(root, 'frontend/desktop-dist'));
const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-ui-'));
const reports = [];
const requests = [];
const errors = [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost') return route.abort();
    const file = /^\/assets\/[\w.-]+$/.test(url.pathname) ? url.pathname : '/index.html';
    return route.fulfill({ path: path.join(web, file) });
  });
  await page.exposeFunction('desktopInvoke', async (cmd, args) => {
    if (cmd === 'list_reports') return reports;
    if (cmd === 'read_report_json') return JSON.parse(await fs.readFile(reports[0].json_path, 'utf8'));
    if (cmd === 'read_report') return fs.readFile(reports[0].report_path, 'utf8');
    if (cmd !== 'run_verification') return [];
    const request = args.request;
    requests.push(request);
    const input = { version: 1, workspace: { reportsDir: cwd },
      proposal: request.proposal, plan: request.plan, confirmPlan: request.confirm_plan, planPhase: request.plan_phase,
      options: { repo: request.repo, milestone: request.milestone, semanticMode: request.semantic_mode, since: request.since } };
    const run = spawnSync(process.execPath, ['--import', path.join(root, 'test/fixtures/proposal-fetch.mjs'),
      path.join(root, 'src/desktop-bridge.js')], {
      input: JSON.stringify(input), env: { GCC_PROPOSAL_FIXTURE: 'ok' }, cwd, encoding: 'utf8', timeout: 10000
    });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const { result } = JSON.parse(run.stdout.split('\n')[0]);
    if (result.json_path) reports.push({ id: 'demo', ...result, repo: 'qa/demo' });
    return result;
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: window.desktopInvoke, transformCallback: () => 1 };
  });
  await page.goto('http://localhost/proposal');
  const button = name => page.getByRole('button', { name });
  const importDraft = button('建立驗收草稿');
  const ai = page.getByRole('checkbox', { name: /OpenAI/ });
  const upload = page.locator('input[type=file]');
  await page.locator('textarea').fill('# Demo\nRepo: qa/demo\n## M1\n- Export PDF\n## M2\n- Create manual');
  await importDraft.click();
  const submit = button('開始驗收');
  await submit.waitFor();
  assert.ok(await submit.isDisabled());
  for (const value of ['src/export.ts', 'exportPdf', 'test/export.test.ts', 'exports a PDF', 'CI', 'v1.0.0']) {
    await page.getByPlaceholder(value, { exact: true }).first().fill(value);
  }
  await page.getByPlaceholder('M1').last().fill('M1 ');
  await page.locator('select').selectOption('M1');
  const confirm = page.getByRole('checkbox', { name: /2 項驗收條件/ });
  await confirm.check();
  await page.getByPlaceholder('src/export.ts').last().fill('README.md');
  assert.ok(!await confirm.isChecked());
  await page.getByPlaceholder('exportPdf').last().fill('make pdf');
  const download = page.waitForEvent('download');
  await button('匯出草稿').click();
  const plan = JSON.parse(await fs.readFile(await (await download).path(), 'utf8'));
  await button('重新匯入').click();
  const uploadPlan = data => upload.setInputFiles({
    name: 'draft.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
  });
  await uploadPlan({ ...plan, source: { ...plan.source, ref: {} } });
  await importDraft.click();
  await page.getByRole('alert').waitFor();
  await upload.setInputFiles([]);
  await ai.check();
  await uploadPlan(plan);
  await importDraft.click();
  await confirm.waitFor();
  assert.ok(!await ai.isChecked());
  await confirm.check();
  await submit.click();
  await page.waitForURL('**/report/demo');
  await page.getByText(/確認清單 SHA-256/).waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].semantic_mode, 'heuristic');
  assert.equal(reports[0].status, 'met');
  assert.deepEqual(errors, []);
  console.log('Passed · draft, phase, edit, export, malformed JSON, consent, verification, report');
} finally {
  await browser.close();
}
// [For Future AI] 原生視窗和檔案對話框另行驗收。
