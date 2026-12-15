/** __ai_context__：從自含 HTML 輸出 PDF；等待圖片解碼，任何失敗都關閉 Chromium。 */
import { chromium } from 'playwright';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export async function exportPdf(htmlPath, pdfPath) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    // 報告只允許本身 HTML 與嵌入資料；匯出不觸發遠端請求或讀取其他本機檔案。
    const url = pathToFileURL(path.resolve(htmlPath)).href;
    await page.route('**/*', route => route.request().url() === url || route.request().url().startsWith('data:') ? route.continue() : route.abort());
    await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode())); });
    await page.pdf({ path: pdfPath, format: 'A4', margin: { top:'20mm',right:'20mm',bottom:'20mm',left:'20mm' }, printBackground: true });
  } finally { await browser.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    if (!process.argv[2] || !process.argv[3]) throw new Error('Usage: node html-to-pdf.js <htmlPath> <pdfPath>');
    await exportPdf(process.argv[2], process.argv[3]);
    console.log(`PDF exported successfully to: ${process.argv[3]}`);
  } catch (error) { console.error(`PDF export failed: ${error.message}`); process.exitCode = 1; }
}
// [For Future AI] 發布版由 Rust 指定 PLAYWRIGHT_BROWSERS_PATH，不能借用系統瀏覽器。
