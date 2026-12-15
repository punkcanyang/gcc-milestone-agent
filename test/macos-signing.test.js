/** __ai_context__：發行簽章只可使用明確選定且有效的 Developer ID Application。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectIdentity, sha256 } from '../scripts/macos-signing.mjs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const fingerprint = 'A'.repeat(40);
const developer = `  1) ${fingerprint} "Developer ID Application: QA (AB1234CD56)"`;

test('signed builds require an exact application identity and team', () => {
  assert.deepEqual(selectIdentity(fingerprint.toLowerCase(), developer), { fingerprint, team: 'AB1234CD56' });
  for (const value of [undefined, '', '-', 'QA', '0'.repeat(40)]) {
    assert.throws(() => selectIdentity(value, developer));
  }
  for (const value of ['Apple Development', 'Apple Distribution', 'Developer ID Installer']) {
    assert.throws(() => selectIdentity(fingerprint, developer.replace('Developer ID Application', value)));
  }
  assert.throws(() => selectIdentity(fingerprint, developer + '\n' + developer));
  assert.throws(() => selectIdentity(fingerprint, developer.replace('AB1234CD56', '')));
});

test('package checksum matches the exact standalone viewer bytes', async () => {
  const file = new URL('../docs/try/index.html', import.meta.url);
  assert.equal(await sha256(file), createHash('sha256').update(await readFile(file)).digest('hex'));
});
// [For Future AI] 不存取開發者的憑證或提交公證。
