/** __ai_context__：從已建置的 Tauri 應用製作 DMG。只在暫存副本簽署，掛載檢查通過後才輸出。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { checkSignature, sha256, sign, signApplication, signingIdentity } from './macos-signing.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' });
const name = 'GCC Milestone Agent';
const app = name + '.app';
assert.equal(process.platform, 'darwin');
assert.equal(process.arch, 'arm64', 'Use an Apple Silicon Mac with native Node');
run(process.execPath, ['scripts/build-web.mjs', '--check']);
const release = process.argv[2] === '--developer-id';
assert.ok(process.argv.length === (release ? 3 : 2), 'Use --developer-id for a signed package');
const identity = release ? signingIdentity() : null;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-dmg-'));
const stage = path.join(tmp, 'stage');
const mount = path.join(tmp, 'volume');
const copy = path.join(stage, app);
const dmg = 'GCC-Milestone-Agent-macOS-arm64.dmg';
const image = path.join(tmp, dmg);
await fs.mkdir(stage);
await fs.mkdir(mount);
run('/usr/bin/ditto', [path.join(root, 'frontend/src-tauri/target/release/bundle/macos', app), copy]);
const engine = path.join(app, 'Contents/Resources/engine');
const manifest = JSON.parse(await fs.readFile(path.join(stage, engine, 'manifest.json'), 'utf8'));
assert.equal(manifest.arch, process.arch);
assert.equal(manifest.platform, process.platform);
// Xcode 26 會把 -verify_arch 後面的所有參數解析為架構名稱。
run('/usr/bin/lipo', [path.join(copy, 'Contents/MacOS/gcc-milestone-agent-ui'), '-verify_arch', 'arm64']);
if (release) {
  await signApplication(copy, identity, tmp);
} else {
  const signing = spawnSync('/usr/bin/codesign', ['-dv', copy], { encoding: 'utf8' });
  if (signing.stderr.includes('Signature=adhoc') || signing.stderr.includes('not signed at all')) {
    run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', copy]);
  }
}
run('/usr/bin/codesign', ['--verify', '--strict', copy]);
await fs.symlink('/Applications', path.join(stage, 'Applications'));
await fs.writeFile(path.join(stage, '安裝說明.txt'), [
  '將 GCC Milestone Agent 拖到 Applications，再從「應用程式」開啟。',
  release ? '適用於 Apple Silicon Mac，需 macOS 12 或更新版本。' :
    '此測試版限 Apple Silicon Mac，未經 Apple 公證。若系統封鎖，請保留原有安全設定。',
  '可直接用瀏覽器開啟下載包內的 index.html 體驗離線範例。'
].join('\n'));
run('/usr/bin/hdiutil', ['create', '-volname', name, '-fs', 'HFS+', '-srcfolder', stage, '-format', 'UDZO', image]);
if (release) sign(image, identity, { image: true });
run('/usr/bin/hdiutil', ['verify', image]);
run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, image]);
try {
  assert.equal(await fs.readlink(path.join(mount, 'Applications')), '/Applications');
  run('/usr/bin/codesign', ['--verify', '--strict', path.join(mount, app)]);
  if (release) checkSignature(path.join(mount, app), identity.team);
  run(process.execPath, ['scripts/stage-b-package-smoke.mjs', path.join(mount, engine)]);
} finally {
  run('/usr/bin/hdiutil', ['detach', mount]);
}

const base = path.join(root, 'artifacts');
await fs.mkdir(base, { recursive: true });
const output = release ? await fs.mkdtemp(path.join(base, 'signed-')) : base;
const checks = [];
for (const [source, file] of [[image, dmg], [path.join(root, 'docs/try/index.html'), 'index.html']]) {
  const target = path.join(output, file);
  await fs.copyFile(source, target);
  checks.push(await sha256(target) + '  ' + file);
}
await fs.writeFile(path.join(output, 'SHA256SUMS'), checks.join('\n') + '\n');
console.log(release ? 'Signed, pending notarization' : 'Preview', output);
console.log(checks.join('\n'));
// [For Future AI] 開發用 ad hoc 簽章不代表 Developer ID 或公證。保留已有的有效發行簽章。
