/**
 * __ai_context__
 * 模組角色：Provider 系統的類型定義與共用工具函數
 * 系統位置：所有 provider 和 milestone-check.js 共同依賴的基礎模組
 * 核心職責：
 *   1. 定義 EvidenceItem、CollectContext、ProviderResult 的 JSDoc 類型
 *   2. 提供共用的 HTTP fetch 工具（含重試邏輯）
 *   3. 定義所有合法的 evidence type 和 source 列舉
 */

// 日期與事件使用相同的 ISO 格式。Date.parse 會把 2 月 30 日偷偷轉成 3 月。
export function isIsoDate(value) {
    if (typeof value !== 'string') return false;
    const match = /^(\d{4}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d))?$/i.exec(value);
    return Boolean(match && Number.isFinite(Date.parse(value)) &&
        new Date(match[1]).toISOString().slice(0, 10) === match[1]);
}

// 合併與分頁排序需有時刻，避免用當日零點猜測事件是否落在區間內。
export function isIsoTimestamp(value) {
    return isIsoDate(value) && value.length > 10;
}

// --- 合法的 evidence type 列舉 ---
// WHY: 集中管理避免各 provider 各自定義導致不一致
export const EVIDENCE_TYPES = {
    COMMIT: 'commit',
    PULL: 'pull',
    ISSUE: 'issue',
    RELEASE: 'release',
    CI_RUN: 'ci_run',
    DELIVERY_DIFF: 'delivery_diff',
    COMMUNITY_METRIC: 'community_metric',
    PACKAGE: 'package',
    URL_CHECK: 'url_check',
    DISCUSSION: 'discussion',
    SOCIAL_METRIC: 'social_metric',
    SMART_CONTRACT: 'smart_contract',
    CONTENT_ARTICLE: 'content_article'
};

// --- 合法的 provider source 列舉 ---
export const PROVIDER_SOURCES = {
    GITHUB_API: 'github-api',
    GITHUB_ACTIONS: 'github-actions',
    GITHUB_COMMUNITY: 'github-community',
    NPM_REGISTRY: 'npm-registry',
    URL_CHECKER: 'url-checker',
    GITHUB_DISCUSSIONS: 'github-discussions',
    TWITTER_BROWSER: 'twitter-browser',
    ETHERSCAN_API: 'etherscan-api',
    ARTICLE_CRAWLER: 'article-crawler',
    DISCORD_API: 'discord-api',
    TELEGRAM_GROUP: 'telegram-group'
};

/**
 * @typedef {Object} EvidenceItem
 * @property {string} type - 證據類型（見 EVIDENCE_TYPES）
 * @property {string} source - 提供此證據的 provider 名稱（見 PROVIDER_SOURCES）
 * @property {string} title - 證據標題
 * @property {string} body - 證據內容
 * @property {string} url - 證據連結
 * @property {Object} [metadata] - provider 特有的附加資訊
 */

/**
 * @typedef {Object} CollectContext
 * @property {string} owner - GitHub repo owner
 * @property {string} name - GitHub repo name
 * @property {string|null} sinceIso - ISO 起始時間（含）
 * @property {string|null} [untilIso] - ISO 結束時間（含）
 * @property {string|null} token - GitHub/API token（可選）
 * @property {Object} [options] - provider 特有選項
 */

/**
 * @typedef {Object} ProviderResult
 * @property {EvidenceItem[]} items - 收集到的證據項目
 * @property {Record<string, number>} counts - 各類型的數量統計
 * @property {Record<string, string[]>} links - 各類型的樣本連結（最多 5 個）
 * @property {Object} [metadata] - provider 特有的附加資訊
 */

/**
 * @typedef {Object} ProviderDefinition
 * @property {string} name - Provider 唯一識別名稱
 * @property {string[]} types - 此 provider 支援的 evidence type 清單
 * @property {function(CollectContext): Promise<ProviderResult>} collect - 收集函數
 */

// --- 共用 HTTP 工具 ---

async function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * WHY: 帶重試的 HTTP JSON fetch，供所有需要呼叫外部 API 的 provider 共用
 * 支援 429 rate limit 和 5xx server error 的自動重試
 *
 * @param {string} url - 請求 URL
 * @param {Object} [options] - fetch 選項
 * @param {Record<string, string>} [options.headers] - 額外 headers
 * @param {number} [options.retries] - 最大重試次數（預設 2）
 * @returns {Promise<any>} - 解析後的 JSON
 */
async function requestJson(url, { headers = {}, retries = 2, returnHeaders = false, timeoutMs = 15000 } = {}) {
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
            if (res.ok) {
                const data = await res.json();
                return returnHeaders ? { data, headers: res.headers } : data;
            }
            const body = await res.text();
            const error = new Error(`HTTP ${res.status} ${res.statusText}: ${body.slice(0, 300)}`);
            error.status = res.status;
            error.retryAfter = Math.min(30, Math.max(0, Number(res.headers.get('retry-after')) || 0));
            throw error;
        } catch (error) {
            if (attempt === retries || (error.status && error.status !== 429 && error.status < 500)) throw error;
            await sleep((error.retryAfter || attempt + 1) * 1000);
        }
    }
}

export async function fetchWithRetry(url, options = {}) {
    return requestJson(url, options);
}

export async function githubFetch(url, token, options = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'gcc-milestone-agent' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return requestJson(url, { ...options, headers });
}

/**
 * WHY: 向下相容包裝，返回 { data, headers } 格式
 * 用於需要讀取 response headers 的場景（如 GitHub API 分頁）
 *
 * @param {string} url - GitHub API URL
 * @param {string|null} token - GitHub PAT（可選）
 * @param {number} [retries] - 最大重試次數
 * @returns {Promise<{ data: any, headers: Headers }>}
 */
export async function githubFetchWithHeaders(url, token, retries = 2) {
    return githubFetch(url, token, { retries, returnHeaders: true });
}

/**
 * WHY: 事件時間的範圍兩端皆包含；未限制區間時保留原始證據。
 *
 * @param {string|null} sinceIso - ISO 日期字串
 * @param {string|null} [untilIso] - ISO 日期字串
 * @returns {function(string|null): boolean}
 */
export function makeTimeFilter(sinceIso, untilIso) {
    if (!sinceIso && !untilIso) return () => true;
    const start = sinceIso ? Date.parse(sinceIso) : -Infinity;
    const end = untilIso ? Date.parse(untilIso) : Infinity;
    if (!(start <= end)) throw new Error('Invalid time range: since must be on or before until');
    return (dateText) => {
        const timestamp = isIsoDate(dateText) ? Date.parse(dateText) : NaN;
        return timestamp >= start && timestamp <= end;
    };
}

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - 所有 provider 必須返回符合 ProviderResult 結構的結果
 *    - EvidenceItem.source 必須使用 PROVIDER_SOURCES 中的值
 *    - fetchWithRetry 假設所有 API 回傳 JSON 格式
 * 2. 潛在邊界情況：
 *    - fetchWithRetry 不處理 non-JSON responses（如 HTML error pages）
 *    - githubFetch 在 token 為空字串時不會添加 Authorization header
 *    - makeTimeFilter 使用 Date 解析，可能受時區影響
 * 3. 模組依賴：
 *    - 無外部依賴，是所有 provider 的基礎模組
 */
