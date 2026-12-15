import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright';
import { getBrowser, createPage, closePage, closeBrowser, installPublicNetworkPolicy } from '../src/providers/browser-runner.js';
import { mapLimited } from '../src/providers/article-crawler.js';

function fakeBrowser({ failSetup = false } = {}) {
  const stats = { browserClosed: 0, contexts: 0, contextClosed: 0 };
  return { stats,
    newContext: async options => {
      assert.equal(options.serviceWorkers, 'block');
      stats.contexts++;
      const ctx = new EventEmitter();
      ctx.close = async () => { stats.contextClosed++; ctx.emit('close'); };
      ctx.routeWebSocket = async () => {};
      ctx.route = async () => { if (failSetup) throw new Error('setup failed'); };
      ctx.addInitScript = async () => {};
      ctx.newPage = async () => ({ context: () => ctx });
      return ctx;
    }, close: async () => { stats.browserClosed++; }
  };
}

test('R09: 20 concurrent calls launch one browser and close all contexts', async () => {
  const original = chromium.launch; let launches = 0; const browser = fakeBrowser();
  try {
    chromium.launch = async () => { launches++; await new Promise(r => setTimeout(r, 5)); return browser; };
    const pages = await Promise.all(Array.from({length:20}, () => createPage()));
    assert.equal(launches, 1);
    await closePage(pages[0]);
    await Promise.all([closeBrowser(), closeBrowser()]);
    assert.equal(browser.stats.contextClosed, 20);
    assert.equal(browser.stats.browserClosed, 1);
  } finally { await closeBrowser(); chromium.launch = original; }
});

test('R09: failed launch can retry, failed context setup always closes context', async () => {
  const original = chromium.launch;
  try {
    chromium.launch = async () => { throw new Error('launch failed'); };
    await assert.rejects(getBrowser(), /launch failed/);
    const browser = fakeBrowser({failSetup:true}); chromium.launch = async () => browser;
    await assert.rejects(createPage(), /setup failed/);
    assert.equal(browser.stats.contextClosed, 1);
    await closeBrowser();
    assert.equal(browser.stats.browserClosed, 1);
  } finally { await closeBrowser(); chromium.launch = original; }
});

test('R09: cancellation during launch closes late browser and rejects page creation', async () => {
  const original = chromium.launch; let release; const browser = fakeBrowser();
  try {
    chromium.launch = () => new Promise(resolve => { release = () => resolve(browser); });
    const pending = createPage();
    const rejection = assert.rejects(pending, /cancelled/);
    const closing = closeBrowser();
    release();
    await Promise.all([rejection, closing]);
    assert.equal(browser.stats.browserClosed, 1);
    assert.equal(browser.stats.contexts, 0);
  } finally { await closeBrowser(); chromium.launch = original; }
});

test('R09: article worker pool is bounded, preserves order and settles failures', async () => {
  let active = 0, max = 0;
  const results = await mapLimited(Array.from({length:20}, (_, i) => i), async i => {
    active++; max = Math.max(max, active);
    try { await new Promise(r => setTimeout(r, 2)); if (i === 7) throw new Error('article failed'); return i; }
    finally { active--; }
  });
  assert.equal(max, 4); assert.equal(active, 0);
  assert.equal(results[7].status, 'rejected');
  assert.equal(results[19].value, 19);
});

test('R07: browser policy intercepts subresources and closes WebSockets', async () => {
  const context = new EventEmitter(); let handler, socketHandler;
  context.route = async (pattern, h) => { assert.equal(pattern, '**/*'); handler=h; };
  context.routeWebSocket = async (pattern, h) => { socketHandler=h; };
  await installPublicNetworkPolicy(context);
  let socketClosed=false; socketHandler({close:()=>{socketClosed=true;}}); assert.ok(socketClosed);
  let aborted = false;
  await handler({ request: () => ({ url:()=> 'http://127.0.0.1/resource', method:()=> 'GET', headers:()=>({}) }), abort:async()=>{aborted=true;}, fulfill:async()=>assert.fail('must not fulfill private resource') });
  assert.ok(aborted);
  context.emit('close');
});
