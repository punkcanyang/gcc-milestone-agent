/** __ai_context__：建立可獨立執行的桌面引擎資源，不下載或依賴使用者 PATH。 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(root, 'package.json'));
const target = path.resolve(process.argv[2] || path.join(root, 'frontend/src-tauri/resources/engine'));
const destination = `${target}.staging-${crypto.randomUUID()}`;
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
if (+process.versions.node.split('.')[0] < 22) throw new Error('Desktop packaging requires Node >=22');
// Homebrew 等動態連結的 Node 不能假裝成獨立 runtime；請使用官方 Node distribution。
if (process.platform === 'darwin') {
  const linked = execFileSync('/usr/bin/otool', ['-L', process.execPath], { encoding: 'utf8' }).split('\n').slice(1).map(line => line.trim().split(' ')[0]).filter(Boolean);
  if (linked.some(library => !library.startsWith('/usr/lib/') && !library.startsWith('/System/Library/'))) throw new Error('Node links non-system libraries; package an official standalone Node distribution');
}
const nodeLicense = process.env.GCC_NODE_LICENSE || path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'LICENSE' : '../LICENSE');
await fs.access(nodeLicense);
await fs.mkdir(destination, { recursive: true });
for (const name of ['src','profiles']) await fs.cp(path.join(root,name),path.join(destination,name),{recursive:true, filter: source => path.basename(source) !== '.DS_Store'});
await fs.copyFile(path.join(root,'LICENSE'),path.join(destination,'LICENSE'));
await fs.copyFile(nodeLicense,path.join(destination,'NODE-LICENSE'));
await fs.writeFile(path.join(destination,'package.json'),JSON.stringify({type:'module',version:pkg.version}));
const copied = new Set();
async function copyDependency(name) {
  if (copied.has(name)) return; copied.add(name);
  const source=path.join(root,'node_modules',name);
  const metadata=JSON.parse(await fs.readFile(path.join(source,'package.json'),'utf8'));
  await fs.cp(source,path.join(destination,'node_modules',name),{recursive:true});
  for (const dependency of Object.keys(metadata.dependencies || {})) await copyDependency(dependency);
}
for(const name of Object.keys(pkg.dependencies)) await copyDependency(name);
await fs.mkdir(path.join(destination,'bin'),{recursive:true});
const nodeName=process.platform==='win32'?'node.exe':'node';
await fs.copyFile(process.execPath,path.join(destination,'bin',nodeName));
await fs.chmod(path.join(destination,'bin',nodeName),0o755);
const core=path.dirname(require.resolve('playwright-core'));
const {registry}=require(path.join(core,'lib/server/registry/index.js'));
for(const name of ['chromium-headless-shell','ffmpeg']) {
  const executable=registry.findExecutable(name);
  await fs.access(executable.executablePath());
  await fs.cp(executable.directory,path.join(destination,'browsers',path.basename(executable.directory)),{recursive:true});
}
const nodeSha256=crypto.createHash('sha256').update(await fs.readFile(process.execPath)).digest('hex');
await fs.writeFile(path.join(destination,'manifest.json'),JSON.stringify({version:1,platform:process.platform,arch:process.arch,nodeVersion:process.version,nodeSha256,engineVersion:pkg.version,dependencies:[...copied]},null,2));
// 只發布完整資源；舊生成物移到旁邊，保留供檢查，絕不混入新包。
try { await fs.access(target); await fs.rename(target, `${target}.previous-${crypto.randomUUID()}`); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
await fs.rename(destination, target);
console.log(`Desktop engine prepared: ${target}`);
// [For Future AI] 目標平台須在該平台原生建置；缺少瀏覽器時明確失敗，不借用另一份安裝。
