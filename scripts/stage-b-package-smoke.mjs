/** __ai_context__：測試完整打包資源，PATH 清空且不讀取使用者憑證／專案資料。 */
import { pdfBytes } from '../test/fixtures/proposal-pdf.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const source=path.resolve(process.argv[2] || path.join(root,'frontend/src-tauri/resources/engine'));
const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),'gcc-b-clean-'));
const engine=path.join(sandbox,'isolated engine');await fs.cp(source,engine,{recursive:true});
const fixture=path.join(sandbox,'fixture.mjs');await fs.copyFile(path.join(root,'test/fixtures/stage-a-fetch.mjs'),fixture);
const node=path.join(engine,'bin',process.platform==='win32'?'node.exe':'node');
const env={PATH:'',HOME:sandbox,TMPDIR:sandbox,TEMP:sandbox,TMP:sandbox,PLAYWRIGHT_BROWSERS_PATH:path.join(engine,'browsers'),
 ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}),GITHUB_TOKEN:'',GH_TOKEN:'',OPENAI_API_KEY:'',ETHERSCAN_API_KEY:''};
await fs.writeFile(path.join(sandbox,'rules.yaml'),'rules:\n  - id: release\n    text: Stable release\n    condition: {type: release.exists}\n');
const input={version:1,pipeline:true,workspace:{reportsDir:path.join(sandbox,'custom reports'),profilesDir:sandbox},
 project:{repo:'owner/repo',configYaml:`rulesFile: ${JSON.stringify(path.join(sandbox,'rules.yaml'))}\ndependencyPolicy: require-met\nproviders: github-api\n`,
 phases:[{phase_id:'M2',title:'Second',depends_on:'["M1"]'},{phase_id:'M1',title:'First',depends_on:'[]'}]},options:{}};
const followUp = spawnSync(node, [path.join(engine, 'src/cli.js'), '--follow-up',
  path.join(root, 'docs/examples/proposal-report.json')], { cwd: sandbox, env, encoding: 'utf8', timeout: 30000 });
assert.equal(followUp.status, 0, followUp.stderr);
assert.match(followUp.stdout, /D2 · Search the full text of reports/);
assert.doesNotMatch(followUp.stdout, /D1 · Export/);
// 由封裝後的 Node 實際載入 unpdf，驗證獨立引擎可以讀取文字 PDF。
const proposal = spawnSync(node, [path.join(engine, 'src/desktop-bridge.js')], {
  cwd: sandbox, env, encoding: 'utf8', timeout: 30000,
  input: JSON.stringify({ version: 1, workspace: input.workspace,
    proposal: { name: 'demo.pdf', pdf: pdfBytes().toString('base64') } })
});
assert.equal(proposal.status, 0, proposal.stdout + proposal.stderr);
assert.equal(JSON.parse(proposal.stdout.split('\n')[0]).result.draft.commitments[0].text, 'Deliver PDF export');
// 檢查打包內容包含新手探索所需的模組，並且探索不建立驗收報告。
const offline = path.join(sandbox, 'proposal-fetch.mjs');
await fs.copyFile(path.join(root, 'test/fixtures/proposal-fetch.mjs'), offline);
const plan = JSON.parse(await fs.readFile(path.join(root, 'docs/examples/proposal-plan.json'), 'utf8'));
plan.commitments = plan.commitments.map(c => ({ ...c, path: '', marker: '', testPath: '', testMarker: '', workflow: '' }));
const lookup = spawnSync(node, ['--import', offline, path.join(engine, 'src/desktop-bridge.js')], {
  cwd: sandbox, env: { ...env, GCC_PROPOSAL_FIXTURE: 'ok' }, encoding: 'utf8', timeout: 30000,
  input: JSON.stringify({ version: 1, workspace: input.workspace, discover: true, plan })
});
assert.equal(lookup.status, 0, lookup.stdout + lookup.stderr);
const found = JSON.parse(lookup.stdout.split('\n')[0]).result;
assert.equal(found.json_path, undefined);
assert.deepEqual(found.discovery.suggestions.map(s => s.criteria.marker), ['exportPdf']);
const run=spawnSync(node,['--import',fixture,path.join(engine,'src/desktop-bridge.js')],{cwd:sandbox,env,input:JSON.stringify(input),encoding:'utf8',timeout:30000});
assert.equal(run.status,0,run.stdout+run.stderr);
const results=run.stdout.trim().split('\n').map(JSON.parse).filter(e=>e.event==='result').map(e=>e.result);
assert.deepEqual(results.map(r=>r.phase_id),['M1','M2']);assert.ok(results.every(r=>r.status==='met'));
// 桌面重播不需要 fetch fixture，原始報告與重播副本都必須可以離線開啟。
const replay=spawnSync(node,[path.join(engine,'src/desktop-bridge.js')],{
  cwd:sandbox,env,input:JSON.stringify({version:1,workspace:input.workspace,replay:results[1].json_path}),
  encoding:'utf8',timeout:30000
});
assert.equal(replay.status,0,replay.stdout+replay.stderr);
const copy=replay.stdout.trim().split('\n').map(JSON.parse).find(e=>e.event==='result').result;
const original=JSON.parse(await fs.readFile(results[1].json_path,'utf8'));
const archived=JSON.parse(await fs.readFile(copy.json_path,'utf8'));
assert.equal(original.schemaVersion,3);
assert.equal(archived.replayOf,original.runId);
assert.equal(archived.evidenceHash,original.evidenceHash);
assert.deepEqual(archived.rules,original.rules);
assert.equal(archived.status,'met');
assert.equal(archived.phase,null);
// 圖片嵌入及特殊字元路徑：放入 fixture 圖片後搬移 HTML，再使用包內瀏覽器匯出。
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII=';
let html=await fs.readFile(results[1].html_path,'utf8');html=html.replace('</body>',`<img src="data:image/png;base64,${png}" alt="fixture"></body>`);
const moved=path.join(sandbox,'moved report # 中文.html');await fs.writeFile(moved,html);
const pdf=path.join(sandbox,'portable report.pdf');
const exported=spawnSync(node,[path.join(engine,'src/html-to-pdf.js'),moved,pdf],{cwd:sandbox,env,encoding:'utf8',timeout:45000});
assert.equal(exported.status,0,exported.stdout+exported.stderr);
const bytes=await fs.readFile(pdf);assert.equal(bytes.subarray(0,4).toString(),'%PDF');assert.ok(bytes.includes(Buffer.from('/Subtype /Image')),'PDF must embed screenshot image');
console.log(JSON.stringify({engine:source,sandbox,phases:results.map(r=>r.phase_id),status:'passed',schemaVersion:original.schemaVersion,replay:archived.status,systemPath:'empty',pdfBytes:bytes.length,pdf},null,2));
// [For Future AI] 這是離線 fixture／本機 Chromium 驗證，不代表外部服務、簽章或發佈已驗證。
