/** __ai_context__：以模擬的瀏覽器驗證實際報告與重播，不傳送網路請求。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { runMilestoneCheck, replayReport } from '../src/milestone-check.js';
import { closeBrowser } from '../src/providers/browser-runner.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII=', 'base64');
const base = { repo: 'qa/browser', milestone: 'privatefolder' };
async function setup(t, text) {
  const cwd = process.cwd();
  const key = process.env.OPENAI_API_KEY;
  process.chdir(await fs.mkdtemp(path.join(os.tmpdir(), 'gcc-browser-review-')));
  delete process.env.OPENAI_API_KEY;
  t.after(async () => {
    process.chdir(cwd);
    if (key !== undefined) process.env.OPENAI_API_KEY = key;
    await closeBrowser();
  });
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline test'); });
  t.mock.method(chromium, 'launch', async () => ({
    async close() {},
    async newContext() {
      const ctx = {
        on() {}, async routeWebSocket() {}, async route() {}, async close() {}, async addInitScript() {},
        async newPage() {
          return {
            context: () => ctx, goto: async () => ({ ok: () => true }),
            async waitForTimeout() {}, async waitForSelector() {}, title: async () => 'Example',
            evaluate: async () => text, screenshot: ({ path }) => fs.writeFile(path, png)
          };
        }
      };
      return ctx;
    }
  }));
}

test('article truncation keeps Unicode valid in the archived and replayed JSON', async t => {
  await setup(t, 'a'.repeat(2999) + '😄' + 'b'.repeat(20));
  const article = await runMilestoneCheck({ ...base, providers: 'article-crawler', articleUrls: 'https://example.org/post' });
  const copy = await replayReport({ replay: article.jsonReportPath });
  for (const report of [article, copy]) {
    const json = JSON.parse(await fs.readFile(report.jsonReportPath, 'utf8'));
    const body = json.evidenceBundle.items[0].body;
    assert.match(body, /a{2999}\n\.\.\. \[Content Truncated\]$/);
    assert.equal(Buffer.from(body).toString('utf8'), body);
    assert.doesNotMatch(JSON.stringify(json), /\\u[dD][89a-fA-F][0-9a-fA-F]{2}/);
  }
});

test('Twitter evidence and keyword hits are independent of screenshot paths', async t => {
  await setup(t, '123');
  const run = out => runMilestoneCheck({ ...base, providers: 'twitter-browser', twitterHandle: 'demo', out });
  const first = await run('privatefolder/report.md');
  const second = await run('clean/report.md');
  const copy = await replayReport({ replay: first.jsonReportPath });
  for (const { payload } of [first, second, copy]) {
    const item = payload.evidenceBundle.items[0];
    assert.doesNotMatch(item.body, /privatefolder|assets|\.png/);
    assert.equal(payload.rules[0].result.hitCount, 0);
    assert.equal(item.id, first.payload.evidenceBundle.items[0].id);
    assert.deepEqual(payload.providerMeta['twitter-browser'].attachmentIds, [first.payload.attachments[0].id]);
  }
});

test('keyword snippets keep both UTF-16 boundaries intact for desktop readers', async t => {
  const text = '😄' + 'a'.repeat(39) + 'privatefolder' + 'a'.repeat(119) + '😄' + 'b'.repeat(20);
  await setup(t, text);
  const article = await runMilestoneCheck({ ...base, providers: 'article-crawler', articleUrls: 'https://example.org/post' });
  const copy = await replayReport({ replay: article.jsonReportPath });
  for (const { payload } of [article, copy]) {
    const snippet = payload.rules[0].result.explainability[0].snippet;
    assert.match(snippet, /privatefolder/);
    assert.equal(Buffer.from(snippet).toString('utf8'), snippet);
  }
});
