/**
 * __ai_context__
 * 模組角色：共用 GitHub REST Link 與 GraphQL 游標分頁，紀錄各來源實際涵蓋範圍。
 * 系統位置：GitHub providers → 本模組 → types.js。
 */
import assert from 'node:assert';
import { githubFetchWithHeaders } from './types.js';

export const MAX_PAGES = 10;

export function extractNextLink(header) {
    return header?.match(/<([^>]+)>\s*;\s*rel="next"/)?.[1] || null;
}

/**
 * fetchPage 回傳 { data, next, total? }。僅對明確依更新時間降冪排序的端點
 * 傳入 updatedAt，遇到比下界更早的資料時才可判定後續分頁不屬於本期。
 */
export async function collectPages(initial, fetchPage, {
    resourceName, maxPages = MAX_PAGES, sinceIso, updatedAt
}) {
    const data = [];
    const info = { pages: 0, maxPages, fetched: 0, truncated: false };
    const visited = new Set();
    const seen = new Set();
    let cursor = initial;
    do {
        visited.add(cursor);
        const page = await fetchPage(cursor);
        assert(Array.isArray(page.data), `Expected array from ${resourceName} API page`);
        // 分頁網址不同仍可能重複同一筆資料。各端點有獨立的識別碼集合。
        for (const row of page.data) {
            const id = row.id ?? row.sha ?? row.login ?? row.url ?? row.html_url;
            if (id != null && seen.has(id)) {
                info.duplicates = (info.duplicates || 0) + 1;
                continue;
            }
            if (id != null) seen.add(id);
            data.push(row);
        }
        info.fetched += page.data.length;
        info.pages++;
        if (Number.isSafeInteger(page.total)) {
            if (info.total != null && info.total !== page.total) info.stopReason = 'total changed between pages';
            info.total = page.total;
        }
        if (info.duplicates) info.stopReason = 'duplicate records';
        if (info.total < info.fetched) info.stopReason = 'more records than reported total';
        if (info.stopReason) break;

        cursor = page.next;
        if (cursor && sinceIso && updatedAt && page.data.length && Date.parse(updatedAt(page.data.at(-1))) < Date.parse(sinceIso)) {
            info.stoppedAtSince = true;
            break;
        }
        if (!cursor) {
            if (info.total > data.length || page.hasNext) info.stopReason = 'missing next page';
            break;
        }
        if (info.pages >= maxPages) info.stopReason = 'page limit';
        else if (visited.has(cursor)) info.stopReason = 'repeated page';
    } while (!info.stopReason);

    info.truncated = Boolean(info.stopReason);
    return { data, info };
}

export function collectRestPages(url, token, { field, ...options }) {
    return collectPages(url, async pageUrl => {
        if (new URL(pageUrl).origin !== 'https://api.github.com') throw new Error('Unexpected GitHub pagination origin');
        const { data, headers } = await githubFetchWithHeaders(pageUrl, token);
        return {
            data: field ? data?.[field] : data,
            total: field ? data?.total_count : undefined,
            next: extractNextLink(headers?.get('link'))
        };
    }, options);
}

export function selectEvents(page, inWindow, eventTime) {
    return page.data.filter(item => {
        const date = eventTime(item);
        if (inWindow(date)) return true;
        if (!Number.isFinite(Date.parse(date))) page.info.invalidTimes = (page.info.invalidTimes || 0) + 1;
        return false;
    });
}

export function paginationMetadata(resources) {
    const pagination = {};
    const reasons = [];
    for (const [name, { info }] of Object.entries(resources)) {
        pagination[name] = info;
        if (info.truncated) reasons.push(`${name} truncated after ${info.pages} page(s): ${info.stopReason}`);
        if (info.invalidTimes) reasons.push(`${name}: ${info.invalidTimes} missing or invalid event time(s)`);
    }
    return reasons.length ? { pagination, collectionStatus: 'partial', reason: reasons.join('; ') } : { pagination };
}

// [For Future AI] 滿頁但沒有下一頁且總數相符時仍是完整收集。報告的樣本連結數不影響證據數。
