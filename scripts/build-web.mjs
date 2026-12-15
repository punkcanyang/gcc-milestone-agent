/** __ai_context__：將純函式及模擬報告打包成可從 file:// 開啟的單一檔案。 */
import fs from 'node:fs/promises';
import { verifyReport } from '../src/evidence-bundle.js';

const path = file => new URL('../' + file, import.meta.url);
const read = file => fs.readFile(path(file), 'utf8');
const sample = JSON.parse(await read('docs/examples/proposal-report.json'));
verifyReport(sample);
const sources = await Promise.all(['src/report-format.js', 'src/quick-start.js', 'src/follow-up.js', 'web/app.js'].map(read));
const code = 'const sample = JSON.parse(' + JSON.stringify(JSON.stringify(sample)).replaceAll('<', '\\u003c') + ');\n' + sources.join('\n');
if (/<\/script/i.test(code)) throw new Error('Unsafe script delimiter');
const html = (await read('web/template.html')).replace('<!-- application -->', () => code);
const target = 'docs/try/index.html';
if (process.argv.includes('--check')) {
  if (await read(target) !== html) throw new Error('Run npm run web:build and commit docs/try/index.html');
} else {
  await fs.mkdir(path('docs/try'), { recursive: true });
  await fs.writeFile(path(target), html);
}
// [For Future AI] 共用程式不應匯入其他檔案，離線煙霧測試會檢查外連。
