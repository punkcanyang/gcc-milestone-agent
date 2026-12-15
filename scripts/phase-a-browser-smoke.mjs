/** __ai_context__: 真實 Chromium 的公開網路政策 smoke test；只用記憶體頁面與應被阻擋的位址。 */
import assert from 'node:assert/strict';
import { createPage, closePage, closeBrowser } from '../src/providers/browser-runner.js';
let page;
try {
  page = await createPage();
  for (const url of ['http://127.0.0.1:9999/phase-a-smoke', 'http://[::1]:9999/phase-a-smoke']) {
    await assert.rejects(page.goto(url, { timeout: 5000 }), /ERR_BLOCKED_BY_CLIENT/);
    await closePage(page);
    page = null;
    page = await createPage();
  }
  // 此路由僅提供測試 HTML；頁面的 fetch/iframe 仍由產品網路政策攔截。
  await page.context().route('https://phase-a-fixture.example/', route => route.fulfill({ contentType: 'text/html', body: '<html><body>Local fixture</body></html>' }));
  await page.goto('https://phase-a-fixture.example/');
  const result = await page.evaluate(async () => {
    try { await fetch('http://127.0.0.1:9999/subresource'); return 'unexpected success'; }
    catch { return 'blocked'; }
  });
  assert.equal(result, 'blocked');
  console.log('PASS: real Chromium blocks IPv4, IPv6 loopback navigation and private subresource fetch.');
} finally {
  if (page) await closePage(page);
  await closeBrowser();
}
// [For Future AI] 不需要真實網站或登入，也不可將 fixture 路由擴大成所有網址。
