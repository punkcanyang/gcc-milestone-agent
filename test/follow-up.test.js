/** __ai_context__：補件內容與報告完整性。既有 v3 範例也必須可用。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildFollowUp } from '../src/follow-up.js';
import { verifyReport } from '../src/evidence-bundle.js';

const proposal = 'docs/examples/proposal-report.json';
const activity = 'docs/examples/gcc-report.json';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const cli = (...args) => spawnSync(process.execPath, ['src/cli.js', ...args], { encoding: 'utf8' });

test('share only required missing proposal evidence with the team', () => {
  const report = read(proposal);
  const rule = report.rules[1];
  rule.text = 'Search\r\nreports\u202e 100 USDC';
  rule.result.delivery.notes = [{ note: 'private feedback' }];
  const draft = buildFollowUp(report);
  assert.deepEqual(draft.requests.map(r => r.id), ['D2']);
  assert.match(draft.text, /qa\/demo.*\n\n1\. M1 · D2 · Search reports （金額略） · 原訂期限 2026-10-31/);
  assert.match(draft.text, /合併 PR 連結和檔案位置/);
  assert.doesNotMatch(draft.text, /D1|private|USDC|src\/search|fullTextSearch|\u202e/);
  rule.required = false;
  assert.equal(buildFollowUp(report).text, '');
  assert.equal(buildFollowUp(read(activity)), null);
});

test('partial delivery can require multiple independent pieces of evidence', () => {
  const report = read(proposal);
  const result = report.rules[1].result;
  result.semantic.verdict = 'partially_met';
  result.delivery.gaps = ['缺少新增內容：x', '同一合併缺少測試：y', '缺少同一 SHA 的成功 push 工作流程：CI',
    '缺少包含此 SHA 的期限內正式版本：v1', '合併時間超過本項期限', '未找到符合指定期間及 PR 的合併紀錄'];
  const draft = buildFollowUp(report);
  assert.equal(draft.requests[0].items.length, 6);
  for (const term of ['行號', '測試案例', 'CI', '正式版本', '延期', '合併日期']) assert.ok(draft.text.includes(term));
});

test('incomplete sources, unknown gaps or missing criteria stay with reviewer', () => {
  for (const mutate of [
    r => { r.collection.status = 'incomplete'; },
    r => { r.collection.providers['github-actions'] = 'partial'; },
    r => { r.evidenceBundle.statuses['github-api'] = 'failed'; },
    r => { r.rules[1].result.delivery.gaps = ['合併時間超過本項期限無法證實']; },
    r => r.providerErrors.push({ message: 'private' }),
    r => { r.rules[1].condition.path = ''; },
    r => r.rules[1].result.delivery.gaps.push('unknown'),
    r => { r.rules[1].result.semantic.verdict = 'inconclusive'; }
  ]) {
    const report = read(proposal);
    mutate(report);
    const draft = buildFollowUp(report);
    assert.equal(draft.text, '');
    assert.equal(draft.reviewer.length, 1);
  }
  const mixed = read(proposal);
  mixed.rules[0].result.semantic.verdict = 'inconclusive';
  const draft = buildFollowUp(mixed);
  assert.match(draft.reviewer[0], /D1/);
  assert.match(draft.text, /D2/);
  assert.doesNotMatch(draft.text, /D1/);
});

test('CLI exports only team text and replay seals matching JSON, Markdown and HTML', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-follow-'));
  const [md, json, html] = ['md', 'json', 'html'].map(ext => path.join(dir, 'result.' + ext));
  const replay = cli('--replay', proposal, '--out', md, '--json-out', json, '--html-out', html);
  assert.equal(replay.status, 0, replay.stderr);
  const report = read(json);
  verifyReport(report);
  assert.deepEqual(report.rules, read(proposal).rules);
  assert.deepEqual(report.followUp, buildFollowUp(read(proposal)));
  for (const file of [html, md]) assert.match(fs.readFileSync(file, 'utf8'), /團隊補件清單（草稿）/);
  assert.ok(fs.readFileSync(html, 'utf8').includes(report.followUp.text));
  const result = cli('--follow-up', proposal);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), report.followUp.text);
  report.followUp.text = 'tampered';
  fs.writeFileSync(json, JSON.stringify(report));
  for (const args of [[json], [activity], [proposal, '--quick', 'qa/demo']]) {
    const invalid = cli('--follow-up', ...args);
    assert.notEqual(invalid.status, 0);
    assert.equal(invalid.stdout, '');
  }
});

test('standalone viewer matches current source and example', () => {
  const check = spawnSync(process.execPath, ['scripts/build-web.mjs', '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});
// [For Future AI] 不需 GitHub、API 金鑰或實際寄送。
