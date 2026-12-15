/** __ai_context__：只在明確指定 Developer ID 的模式簽署暫存副本，私鑰由鑰匙圈管理。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export function selectIdentity(fingerprint, list) {
  assert.match(fingerprint || '', /^[a-fA-F\d]{40}$/, 'Set GCC_SIGN_IDENTITY to a Developer ID Application SHA-1 fingerprint');
  const lines = list.split('\n').filter(line => line.includes(' ' + fingerprint.toUpperCase() + ' "Developer ID Application: '));
  assert.equal(lines.length, 1, 'Expected exactly one valid Developer ID Application identity');
  const team = lines[0].match(/\(([A-Z0-9]{10})\)"\s*$/)?.[1];
  assert.ok(team, 'Cannot identify the signing team');
  return { fingerprint: fingerprint.toUpperCase(), team };
}

export function signingIdentity() {
  return selectIdentity(process.env.GCC_SIGN_IDENTITY,
    execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }));
}

export function checkSignature(file, team, image = false) {
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', file], { stdio: 'inherit' });
  const info = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=4', file], { encoding: 'utf8' });
  assert.equal(info.status, 0, info.stderr);
  assert.match(info.stderr, /^Authority=Developer ID Application: /m);
  assert.ok(info.stderr.split('\n').includes('TeamIdentifier=' + team), 'Signing team mismatch');
  assert.match(info.stderr, /^Timestamp=.+/m);
  if (!image) assert.match(info.stderr, /flags=.*\bruntime\b/);
}

export function sign(file, identity, { image = false, entitlements } = {}) {
  const args = ['--force', '--sign', identity.fingerprint, '--timestamp'];
  if (!image) args.push('--options', 'runtime');
  if (entitlements) args.push('--entitlements', entitlements);
  console.log('Signing', path.basename(file));
  execFileSync('/usr/bin/codesign', [...args, file], { stdio: 'inherit' });
  checkSignature(file, identity.team, image);
}

export async function signApplication(app, identity, temp) {
  const engine = path.join(app, 'Contents/Resources/engine');
  const node = path.join(engine, 'bin/node');
  const manifestFile = path.join(engine, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  assert.equal(await sha256(node), manifest.nodeSha256, 'Packaged Node hash mismatch');
  const browsers = path.join(engine, 'browsers');
  const names = await fs.readdir(browsers);
  const locate = pattern => {
    const matches = names.filter(name => pattern.test(name));
    assert.equal(matches.length, 1, 'Check the packaged browser versions');
    return path.join(browsers, matches[0]);
  };
  const shell = path.join(locate(/^chromium_headless_shell-\d+$/), 'chrome-headless-shell-mac-arm64');
  const components = [
    ...['libEGL.dylib', 'libGLESv2.dylib', 'libvk_swiftshader.dylib'].map(name => path.join(shell, name)),
    path.join(locate(/^ffmpeg-\d+$/), 'ffmpeg-mac'), path.join(shell, 'chrome-headless-shell'), node
  ];
  const entitlements = path.join(temp, 'jit.plist');
  await fs.writeFile(entitlements, '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>\n');
  for (const component of components) {
    assert.equal(await fs.realpath(component), path.join(await fs.realpath(engine), path.relative(engine, component)));
    execFileSync('/usr/bin/lipo', [component, '-verify_arch', 'arm64']);
    const jit = component === node || path.basename(component) === 'chrome-headless-shell';
    sign(component, identity, jit ? { entitlements } : {});
  }
  manifest.nodeSha256 = await sha256(node);
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  sign(app, identity);
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
}
// [For Future AI] 使用 --deep 驗證，簽署須由內往外。Chromium 更新後須重新確認原生元件及權限。
