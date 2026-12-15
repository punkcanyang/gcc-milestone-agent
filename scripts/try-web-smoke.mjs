/** __ai_context__：直接以離線 Chromium 開啟成品，驗證報告、草稿及小螢幕操作。 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderHtmlReport } from '../src/html-report.js';
import { buildFollowUp } from '../src/follow-up.js';
import { digest } from '../src/evidence-bundle.js';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1160, height: 1024 } });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
  await page.goto(new URL('../docs/try/index.html', import.meta.url).href);
  const draft = page.locator('#draft');
  const input = page.locator('#file');
  const upload = buffer => input.setInputFiles({ name: 'local.json', mimeType: 'application/json', buffer });
  await page.click('#demo');
  assert.match(await draft.inputValue(), /D2/);
  assert.doesNotMatch(await draft.inputValue(), /D1/);
  if (process.env.GCC_UI_PREVIEW) await page.screenshot({
    path: path.join(process.env.GCC_UI_PREVIEW, 'offline.png'), fullPage: true
  });
  await page.locator('summary').first().click();
  await page.locator('pre').first().waitFor();
  await page.setViewportSize({ width: 360, height: 680 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.copied = text; } }
  }));
  await draft.fill('已修改的測試草稿');
  await page.click('#copy');
  assert.equal(await page.evaluate(() => window.copied), await draft.inputValue());
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('blocked'); }; });
  await page.click('#copy');
  await page.getByText(/無法存取剪貼簿/).waitFor();
  const download = page.waitForEvent('download');
  await page.click('#download');
  assert.equal(await fs.readFile(await (await download).path(), 'utf8'), await draft.inputValue());
  await page.click('#reset');
  assert.match(await draft.inputValue(), /D2/);
  const ok = () => page.getByText(/SHA-256 相符/).waitFor();
  const sample = JSON.parse(await fs.readFile(new URL('../docs/examples/proposal-report.json', import.meta.url)));
  await upload(Buffer.from(JSON.stringify(sample)));
  await ok();
  assert.match(await draft.inputValue(), /D2/);
  await input.setInputFiles('docs/examples/gcc-report.json');
  await ok();
  assert.ok(await draft.isHidden());
  assert.equal(await draft.inputValue(), '');
  const { reportHash, ...content } = sample;
  content.repo = '<img src=x onerror=alert(1)>';
  await upload(Buffer.from(JSON.stringify({ ...content, reportHash: digest(content) })));
  await ok();
  assert.equal(await page.locator('img').count(), 0);
  content.evidenceBundle.items[0].title = 'modified';
  content.evidenceHash = digest(content.evidenceBundle);
  await upload(Buffer.from(JSON.stringify({ ...content, reportHash: digest(content) })));
  await page.getByText(/無法開啟/).waitFor();
  assert.equal(await draft.inputValue(), '');
  assert.ok(await page.locator('#report').isHidden());
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-size-'));
  const large = path.join(dir, 'large.json');
  await fs.writeFile(large, '');
  await fs.truncate(large, 8 * 1024 * 1024 + 1);
  await input.setInputFiles(large);
  await page.getByText(/檔案超過/).waitFor();
  await page.click('#demo');
  await page.click('#clear');
  assert.equal(await draft.inputValue(), '');
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      return new Promise(resolve => { window.completeRead = async () => resolve(await read.call(this)); });
    };
  });
  await input.setInputFiles('docs/examples/gcc-report.json');
  await page.getByText(/正在核對報告/).waitFor();
  await page.click('#demo');
  await page.evaluate(() => window.completeRead());
  await page.waitForFunction(() => new Promise(resolve => requestAnimationFrame(() => resolve(true))));
  assert.match(await draft.inputValue(), /D2/);
  assert.ok(await page.getByText(/範例使用模擬資料/).isVisible());
  const followUp = buildFollowUp(sample);
  await page.setContent(renderHtmlReport({ ...sample, followUp }));
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await page.click('#copyDraft');
  assert.equal(await page.evaluate(() => window.copied), followUp.text);
  await page.emulateMedia({ media: 'print' });
  assert.ok(await page.locator('#copyDraft').isHidden());
  assert.ok(await page.locator('#draft').isVisible());
  assert.deepEqual(errors, []);
  console.log('Passed · file:// offline, 360px, evidence, edit/copy/download/reset, proposal, GCC, safe text, hashes, size, clearing');
} finally {
  await browser.close();
}
// [For Future AI] 不需要本機伺服器、帳號或外部 API。
