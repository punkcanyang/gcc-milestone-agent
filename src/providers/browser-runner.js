/**
 * __ai_context__
 * 模組角色：Browser Runner 基礎設施 — 包裝 Playwright 提供瀏覽器自動化能力
 * 系統位置：providers/index.js → 各 browser provider (如 twitter-browser.js) → [本模組]
 * 核心職責：
 *   1. 管理 Playwright browser 的生命週期 (launch, close)
 *   2. 提供反偵測配置 (User-Agent, Viewport) 的 Page
 *   3. 提供截圖功能，並將圖片保存到本地路徑，回傳可供 HTML 報告引用的相對路徑
 */

import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { publicRequest } from './public-network.js';

// WHY: 預設截圖儲存目錄


let browserInstance = null;
let browserPromise = null;
let closingPromise = null;
let generation = 0;
const contexts = new Set();

export async function getBrowser() {
    if (closingPromise) throw new Error('Browser is closing');
    if (!browserPromise) {
        browserPromise = chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] })
            .then(browser => { browserInstance = browser; return browser; })
            .catch(error => { browserPromise = null; throw error; });
    }
    return browserPromise;
}

export async function closeBrowser() {
    if (closingPromise) return closingPromise;
    generation++;
    const pending = browserPromise;
    closingPromise = (async () => {
        try {
            const browser = pending ? await pending.catch(() => null) : null;
            const results = await Promise.allSettled([...contexts].map(context => context.close()));
            contexts.clear();
            if (browser) await browser.close();
            const failure = results.find(result => result.status === 'rejected');
            if (failure) throw failure.reason;
        } finally {
            browserInstance = null;
            browserPromise = null;
        }
    })();
    try { await closingPromise; } finally { closingPromise = null; }
}

export async function closePage(page) {
    const context = page.context();
    try { await context.close(); } finally { contexts.delete(context); }
}

export async function installPublicNetworkPolicy(context) {
    const controller = new AbortController();
    context.on('close', () => controller.abort());
    // 不讓 WebSocket 或 Service Worker 繞過 HTTP request 攔截。
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
        try {
            const request = route.request();
            const result = await publicRequest(request.url(), { method: request.method(), headers: request.headers(), followRedirects: false, signal: controller.signal });
            const headers = Object.fromEntries(Object.entries(result.headers).filter(([key, value]) => value !== undefined && !['transfer-encoding', 'connection', 'content-length'].includes(key)).map(([key, value]) => [key, Array.isArray(value) ? value.join('\n') : String(value)]));
            await route.fulfill({ status: result.status, headers, body: result.body });
        } catch {
            await route.abort('blockedbyclient').catch(() => {});
        }
    });
}

// WHY: 註冊進程退出時的清理邏輯，防止瀏覽器實例洩漏
// 使用 process.once 確保只執行一次
process.once('exit', () => {
    if (browserInstance) {
        browserInstance.close().catch(() => {
            // 退出時忽略關閉錯誤
        });
    }
});

process.once('SIGINT', async () => {
    await closeBrowser();
    process.exit(130);
});

process.once('SIGTERM', async () => {
    await closeBrowser();
    process.exit(143);
});

/**
 * WHY: 建立具備基本反偵測設定的頁面
 * @returns {Promise<import('playwright').Page>}
 */
export async function createPage() {
    const epoch = generation;
    const browser = await getBrowser();
    if (epoch !== generation || closingPromise) throw new Error('Browser creation cancelled');
    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        hasTouch: false,
        isMobile: false,
        locale: 'en-US',
        timezoneId: 'UTC',
        serviceWorkers: 'block',
        acceptDownloads: false
    });

    contexts.add(context);
    try {
    if (epoch !== generation || closingPromise) throw new Error('Browser creation cancelled');
    await installPublicNetworkPolicy(context);
    // WHY: 注入腳本隱藏 webdriver 標記，進一步反偵測
    await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', {
            get: () => undefined
        });
    });

    const page = await context.newPage();
    return page;
    } catch (error) {
        try { await context.close(); } finally { contexts.delete(context); }
        throw error;
    }
}

/**
 * WHY: 確保截圖目錄存在
 */
async function ensureScreenshotDir(directory) {
    try {
        await fs.mkdir(directory, { recursive: true });
    } catch (err) {
        if (err.code !== 'EEXIST') throw err;
    }
}

/**
 * WHY: 針對給定頁面進行截圖，並回傳可用於報告的 attachment 物件
 * @param {import('playwright').Page} page
 * @param {string} prefix - 檔案名前綴 (e.g. 'twitter')
 * @returns {Promise<{ type: string, path: string, url: string }>}
 */
export async function takeScreenshot(page, prefix = 'screenshot', directory = path.resolve('reports/screenshots')) {
    await ensureScreenshotDir(directory);
    
    // WHY: 使用 UUID 避免檔名衝突
    const uuid = crypto.randomUUID().slice(0, 8);
    const filename = `${prefix.replace(/[^A-Za-z0-9_-]/g, '_')}-${uuid}.png`;
    const absolutePath = path.join(directory, filename);
    
    // WHY: fullPage 截圖能保留更多證據上下文
    await page.screenshot({ path: absolutePath, fullPage: false });
    
    // 由 report-attachments 正規化成可攜的嵌入圖片，provider 不自行猜報告相對路徑。
    return {
        type: 'image',
        path: absolutePath,
        mimeType: 'image/png'
    };
}

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - 核心明確傳入每次執行的截圖目錄；報告附件採自含資料
 *    - 運行環境已經安裝了 playwright 的 chromium binary
 * 2. 潛在邊界情況：
 *    - 某些高度反爬的網站（如 Cloudflare 盾）可能仍會攔截，需要更高級的 stealth 插件
 *    - 若並發數量大，單例 browser 可能會消耗過多記憶體，需要 context 池化
 * 3. 模組依賴：
 *    - playwright
 */
