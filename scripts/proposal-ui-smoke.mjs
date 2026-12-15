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
let delayQuick;
let onQuickStart;
let onReload;
async function waitForBridge(event) {
  let timer;
  try {
    await Promise.race([event, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Desktop bridge did not respond')), 15000);
    })]);
  } finally { clearTimeout(timer); }
}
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
    if (cmd === 'list_reports') {
      onReload?.();
      return reports;
    }
    if (cmd === 'read_report_json') return JSON.parse(await fs.readFile(reports.find(r => r.json_path === args.jsonPath).json_path, 'utf8'));
    if (cmd === 'read_report') return fs.readFile(reports.find(r => r.report_path === args.reportPath).report_path, 'utf8');
    if (cmd !== 'run_verification') return [];
    const request = args.request;
    requests.push(request);
    if (delayQuick && request.profile) {
      onQuickStart();
      await delayQuick;
    }
    const input = { version: 1, workspace: { reportsDir: cwd },
      discover: request.discover, proposal: request.proposal, plan: request.plan, confirmPlan: request.confirm_plan, planPhase: request.plan_phase,
      options: { repo: request.repo, milestone: request.milestone, semanticMode: request.semantic_mode, since: request.since, until: request.until, profile: request.profile } };
    const run = spawnSync(process.execPath, ['--import', path.join(root, 'test/fixtures/proposal-fetch.mjs'),
      path.join(root, 'src/desktop-bridge.js')], {
      input: JSON.stringify(input), env: { GCC_PROPOSAL_FIXTURE: 'ok' }, cwd, encoding: 'utf8', timeout: 10000
    });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const { result } = JSON.parse(run.stdout.split('\n')[0]);
    if (result.json_path) reports.push({ id: 'demo' + reports.length, ...result, repo: 'qa/demo' });
    return result;
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: window.desktopInvoke, transformCallback: () => 1 };
  });
  await page.goto('http://localhost/');
  const button = name => page.getByRole('button', { name });
  const snapshot = async name => {
    if (process.env.GCC_UI_PREVIEW) await page.screenshot({ path: path.join(process.env.GCC_UI_PREVIEW, name + '.png'), fullPage: true });
  };
  await page.getByText('試用範例').waitFor();
  await snapshot('start');
  await page.getByText('試用範例').click();
  await button('查看這兩項的證據').click();
  await page.getByText(/未找到指定檔案/).waitFor();
  await page.getByText('查看證據與判定依據').first().click();
  await page.locator('#team-draft').waitFor();
  await snapshot('demo');
  const draft = page.getByLabel('團隊補件清單（草稿）');
  assert.match(await draft.inputValue(), /D2/);
  assert.doesNotMatch(await draft.inputValue(), /D1/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async text => { window.copied = text; } }
  }));
  await draft.fill('已核對補件項目');
  await button('複製補件清單').click();
  assert.equal(await page.evaluate(() => window.copied), '已核對補件項目');
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => new Promise(resolve => { window.finishCopy = resolve; });
  });
  await button('複製補件清單').click();
  await draft.fill('較新的草稿');
  await page.evaluate(() => window.finishCopy());
  await page.waitForFunction(() => new Promise(resolve => requestAnimationFrame(() => resolve(true))));
  assert.equal(await page.getByText(/已複製/).count(), 0);
  await button('還原草稿').click();
  assert.match(await draft.inputValue(), /D2/);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('blocked'); }; });
  await button('複製補件清單').click();
  await page.getByText(/無法存取剪貼簿/).waitFor();
  assert.equal(requests.length, 0);
  await page.getByText('使用自己的申請書').click();
  const importDraft = button('建立驗收草稿');
  const ai = page.getByRole('checkbox', { name: /OpenAI/ });
  const upload = page.locator('input[type=file]');
  await page.locator('textarea').fill('# Demo\nRepo: qa/demo\n## M1\n- Export PDF\n## M2\n- Create manual');
  await importDraft.click();
  const submit = button('開始驗收');
  await submit.waitFor();
  assert.ok(await submit.isDisabled());
  await page.getByText(/進階設定 · 手動/).first().click();
  await page.getByText(/進階設定 · 手動/).last().click();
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
  await uploadPlan({ ...plan, commitments: plan.commitments.map(c => ({ ...c, id: ' ' + c.id + ' ' })) });
  await importDraft.click();
  await confirm.waitFor();
  assert.ok(!await ai.isChecked());
  await confirm.check();
  await submit.click();
  await page.waitForURL('**/report/demo0');
  await page.getByText(/確認清單 SHA-256/).waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].semantic_mode, 'heuristic');
  assert.equal(requests[1].plan.commitments[0].id, 'D1');
  assert.equal(reports[0].status, 'met');
  await page.goto('http://localhost/');
  const url = page.getByLabel('GitHub 網址');
  await url.fill('https://example.org/qa/demo');
  await button('開始檢查').click();
  await page.getByRole('alert').waitFor();
  assert.equal(requests.length, 2);
  await url.fill('https://github.com/qa/demo');
  await button('開始檢查').click();
  await page.waitForURL('**/report/demo1');
  await page.getByRole("heading", { name: /倉庫活動摘要/ }).waitFor();
  assert.equal(requests[2].profile, 'gcc-allocation');
  await page.goto('http://localhost/');
  await url.fill('HTTPS://GITHUB.COM/grants/board/issues/123');
  await button('開始檢查').click();
  await importDraft.click();
  const discover = button('自動尋找證據');
  await discover.click();
  const adopt = page.getByRole('checkbox', { name: '採用 D1 的建議條件' });
  await adopt.waitFor();
  assert.ok(!await adopt.isChecked());
  assert.equal(requests[4].discover, true);
  assert.equal(requests[4].confirm_plan, undefined);
  assert.equal(reports.length, 2);
  await adopt.check();
  const approve = page.getByRole('checkbox', { name: /1 項驗收條件/ });
  await approve.check();
  await page.getByPlaceholder('M1').fill('M3');
  assert.equal(await adopt.count(), 0);
  assert.ok(!await approve.isChecked());
  await discover.click();
  await adopt.check();
  await page.getByLabel('額外要求正式版本').selectOption('v1.0.0');
  await snapshot('discover');
  await approve.check();
  await submit.click();
  await page.waitForURL('**/report/demo2');
  await page.getByRole("heading", { name: /提案驗收摘要/ }).waitFor();
  const accepted = requests.at(-1).plan.commitments[0];
  assert.equal(accepted.releaseTag, 'v1.0.0');
  assert.equal(accepted.expectedSha, 'a'.repeat(40));
  assert.equal(reports[2].status, 'met');
  await page.getByText('目前沒有可交給團隊的補件項目。').waitFor();
  assert.equal(await draft.count(), 0);
  const altered = JSON.parse(await fs.readFile(reports[2].json_path, 'utf8'));
  altered.repo = 'changed/repo';
  await fs.writeFile(reports[2].json_path, JSON.stringify(altered));
  await page.reload();
  await page.getByText(/無法驗證報告完整性/).waitFor();
  assert.equal(await draft.count(), 0);
  // 快查期間切去離線範例，回應抵達時不能把使用者拉回報告頁。
  await page.goto('http://localhost/');
  let resume;
  delayQuick = new Promise(resolve => { resume = resolve; });
  const started = new Promise(resolve => { onQuickStart = resolve; });
  await url.fill('qa/demo');
  await button('開始檢查').click();
  await waitForBridge(started);
  await page.getByText('試用範例').click();
  await page.waitForURL('**/demo');
  const reloaded = new Promise(resolve => { onReload = resolve; });
  resume();
  await waitForBridge(reloaded);
  await page.waitForFunction(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  assert.equal(new URL(page.url()).pathname, '/demo');
  assert.deepEqual(errors, []);
  console.log('Passed · offline demo, repository, issue, discovery, adoption, invalidation, summary, draft, phase, edit, export, malformed JSON, consent, verification, report');
} finally {
  await browser.close();
}
// [For Future AI] 原生視窗和檔案對話框另行驗收。
