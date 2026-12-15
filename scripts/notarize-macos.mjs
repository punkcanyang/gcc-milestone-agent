/** __ai_context__：只提交明確指定、已通過本機打包檢查的 Developer ID 磁碟映像。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSignature, sha256, signingIdentity } from './macos-signing.mjs';

const root = fileURLToPath(new URL('../artifacts/', import.meta.url));
const [action, name] = process.argv.slice(2);
assert.equal(process.platform, 'darwin');
assert.ok(['submit', 'finish'].includes(action) && process.argv.length === 4,
  'Usage: node scripts/notarize-macos.mjs submit|finish signed-XXXXXX');
assert.match(name || '', /^signed-[a-zA-Z0-9]{6}$/);
const dir = path.join(root, name);
const filename = 'GCC-Milestone-Agent-macOS-arm64.dmg';
const image = path.join(dir, filename);
const record = path.join(dir, 'submission.json');
const profile = process.env.GCC_NOTARY_PROFILE || 'gcc-milestone-agent';
const id = signingIdentity();
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
const notary = (...args) => JSON.parse(execFileSync('/usr/bin/xcrun',
  ['notarytool', ...args, '--keychain-profile', profile, '--output-format', 'json'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));

assert.equal(await fs.realpath(image), path.join(await fs.realpath(root), name, filename));
checkSignature(image, id.team, true);
const hash = await sha256(image);
const htmlHash = await sha256(path.join(dir, 'index.html'));
const checksums = digest => `${digest}  ${filename}\n${htmlHash}  index.html\n`;
assert.equal(await fs.readFile(path.join(dir, 'SHA256SUMS'), 'utf8'), checksums(hash), 'Signed package changed');

if (action === 'submit') {
  // 先查登入狀態。上傳開始後保留記錄，網路中斷時先查詢 Apple 歷史，勿重複送審。
  notary('history');
  const initial = { team: id.team, sha256: hash, started: new Date().toISOString() };
  await fs.writeFile(record, JSON.stringify(initial, null, 2), { flag: 'wx' });
  const submission = notary('submit', image, '--no-progress');
  assert.match(submission.id, /^[0-9a-f-]{36}$/i);
  await fs.writeFile(record, JSON.stringify({ ...initial, id: submission.id }, null, 2));
  console.log('Submitted', submission.id);
} else {
  const saved = JSON.parse(await fs.readFile(record, 'utf8'));
  assert.equal(saved.sha256, hash);
  assert.equal(saved.team, id.team);
  assert.match(saved.id || '', /^[0-9a-f-]{36}$/i);
  const info = notary('info', saved.id);
  assert.equal(info.id, saved.id);
  console.log('Apple notarization', info.status);
  if (info.status !== 'Accepted') {
    if (info.status === 'Invalid') {
      run('/usr/bin/xcrun', ['notarytool', 'log', saved.id, path.join(dir, 'notary-log.json'), '--keychain-profile', profile]);
    }
    process.exit(info.status === 'In Progress' ? 2 : 1);
  }
  // 保留送審原件；只對副本裝訂票證。通過所有檢查後才建立正式輸出目錄。
  const tmp = await fs.mkdtemp(path.join(dir, '.verify-'));
  const final = path.join(tmp, filename);
  const mount = await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-gatekeeper-'));
  await fs.copyFile(image, final);
  run('/usr/bin/xcrun', ['stapler', 'staple', final]);
  run('/usr/bin/xcrun', ['stapler', 'validate', final]);
  checkSignature(final, id.team, true);
  run('/usr/bin/hdiutil', ['verify', final]);
  run('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=4', final]);
  run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, final]);
  try {
    const app = path.join(mount, 'GCC Milestone Agent.app');
    checkSignature(app, id.team);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);
  } finally {
    run('/usr/bin/hdiutil', ['detach', mount]);
  }
  await fs.copyFile(path.join(dir, 'index.html'), path.join(tmp, 'index.html'));
  await fs.writeFile(path.join(tmp, 'SHA256SUMS'), checksums(await sha256(final)));
  await fs.rename(tmp, path.join(dir, 'notarized'));
  console.log('Verified', path.join(dir, 'notarized', filename));
}
// [For Future AI] 不在 CI 預覽工作使用帳號。未收到 Accepted 不得裝訂、標示為已公證或發布。
