/**
 * __ai_context__
 * 模組角色：GitHub REST API Evidence Provider — 從 GitHub API 收集 commits/PRs/issues/releases
 * 系統位置：providers/index.js → [本模組] → types.js
 * 核心職責：
 *   1. 呼叫 GitHub REST API 的 4 個端點收集原始資料
 *   2. 按時間窗口過濾
 *   3. 轉換為統一的 EvidenceItem 格式
 */
import { EVIDENCE_TYPES, PROVIDER_SOURCES, isIsoTimestamp, makeTimeFilter } from './types.js';
import { MAX_PAGES, collectPages, collectRestPages, extractNextLink, paginationMetadata, selectEvents } from './github-pagination.js';

const GITHUB_API = 'https://api.github.com';
const PAGE_SIZE_DEFAULT = 100;
const PAGE_SIZE_RELEASES = 30;

function mergedState(pull) {
    if (pull.state === 'open' || pull.merged_at === null) return false;
    if (!isIsoTimestamp(pull.merged_at)) return null;
    return !pull.draft;
}

function publishedState(release) {
    if (release.draft || release.prerelease || release.published_at === null) return false;
    return isIsoTimestamp(release.published_at) ? true : null;
}

/**
 * GitHub API provider 定義
 * @type {import('./types.js').ProviderDefinition}
 */
const githubApiProvider = {
    name: PROVIDER_SOURCES.GITHUB_API,

    types: [
        EVIDENCE_TYPES.COMMIT,
        EVIDENCE_TYPES.PULL,
        EVIDENCE_TYPES.ISSUE,
        EVIDENCE_TYPES.RELEASE
    ],

    /**
     * WHY: 從 GitHub REST API 收集 4 種類型的活動證據
     * 已合併的 PR 可能在區間結束後再被留言，合併事件本身仍應納入。
     *
     * @param {import('./types.js').CollectContext} ctx
     * @returns {Promise<import('./types.js').ProviderResult>}
     */
    async collect({ owner, name, sinceIso, untilIso, token }) {
        const inWindow = makeTimeFilter(sinceIso, untilIso);
        const sinceQuery = sinceIso ? `&since=${encodeURIComponent(sinceIso)}` : '';
        const untilQuery = untilIso ? `&until=${encodeURIComponent(untilIso)}` : '';
        const base = `${GITHUB_API}/repos/${owner}/${name}`;
        const sorted = { sinceIso, updatedAt: item => item.updated_at };
        const query = `state=all&sort=updated&direction=desc&per_page=${PAGE_SIZE_DEFAULT}`;

        const [commitsRaw, pullsRaw, issuesRaw, releasesRaw] = await Promise.all([
            collectRestPages(`${base}/commits?per_page=${PAGE_SIZE_DEFAULT}${sinceQuery}${untilQuery}`, token, { resourceName: 'commits' }),
            collectRestPages(`${base}/pulls?${query}`, token, { resourceName: 'pulls', ...sorted }),
            collectRestPages(`${base}/issues?${query}`, token, { resourceName: 'issues', ...sorted }),
            collectRestPages(`${base}/releases?per_page=${PAGE_SIZE_RELEASES}`, token, { resourceName: 'releases' })
        ]);

        const pullTime = p => {
            if (isIsoTimestamp(p.merged_at) && inWindow(p.merged_at)) return p.merged_at;
            // 截止日之後的更新無法排除期內合併。缺少合併時間時保留未知狀態。
            if (mergedState(p) === null && (!isIsoTimestamp(p.updated_at) ||
                (untilIso && Date.parse(p.updated_at) > Date.parse(untilIso)))) return null;
            return p.updated_at;
        };
        const commits = selectEvents(commitsRaw, inWindow, c => c.commit?.author?.date);
        const pulls = selectEvents(pullsRaw, inWindow, pullTime);
        const issues = selectEvents(issuesRaw, inWindow, i => i.updated_at).filter(i => !i.pull_request);
        const releases = selectEvents(releasesRaw, inWindow, r => r.published_at || r.created_at);

        const source = PROVIDER_SOURCES.GITHUB_API;

        const items = [
            ...commits.map((c) => ({
                type: EVIDENCE_TYPES.COMMIT,
                source,
                title: c?.commit?.message || '',
                body: '',
                url: c.html_url,
                metadata: { eventAt: c.commit?.author?.date, authoredAt: c.commit?.author?.date, sha: c.sha }
            })),
            ...pulls.map((p) => ({
                type: EVIDENCE_TYPES.PULL,
                source,
                title: p.title || '',
                body: p.body || '',
                url: p.html_url,
                metadata: {
                    eventAt: pullTime(p), updatedAt: p.updated_at, mergedAt: p.merged_at,
                    number: p.number, mergeSha: p.merge_commit_sha,
                    merged: mergedState(p), draft: Boolean(p.draft), state: p.state
                }
            })),
            ...issues.map((i) => ({
                type: EVIDENCE_TYPES.ISSUE,
                source,
                title: i.title || '',
                body: i.body || '',
                url: i.html_url,
                metadata: { eventAt: i.updated_at, updatedAt: i.updated_at }
            })),
            ...releases.map((r) => ({
                type: EVIDENCE_TYPES.RELEASE,
                source,
                title: r.name || r.tag_name || '',
                body: r.body || '',
                url: r.html_url,
                metadata: {
                    eventAt: r.published_at || r.created_at, publishedAt: r.published_at, createdAt: r.created_at,
                    published: publishedState(r), flagsKnown: typeof r.draft === 'boolean' && typeof r.prerelease === 'boolean',
                    draft: Boolean(r.draft), prerelease: Boolean(r.prerelease), tag: r.tag_name
                }
            }))
        ];

        const counts = {
            commits: commits.length,
            pulls: pulls.length,
            issues: issues.length,
            releases: releases.length
        };

        const links = {
            commits: commits.slice(0, 5).map((c) => c.html_url),
            pulls: pulls.slice(0, 5).map((p) => p.html_url),
            issues: issues.slice(0, 5).map((i) => i.html_url),
            releases: releases.slice(0, 5).map((r) => r.html_url)
        };

        return {
            items,
            counts,
            links,
            metadata: {
                pageSizeDefault: PAGE_SIZE_DEFAULT,
                pageSizeReleases: PAGE_SIZE_RELEASES,
                maxPages: MAX_PAGES,
                ...paginationMetadata({ commits: commitsRaw, pulls: pullsRaw, issues: issuesRaw, releases: releasesRaw })
            }
        };
    }
};

export default githubApiProvider;

export const _internal = {
    extractNextLink,
    // 保留既有內部測試的陣列介面。
    async fetchPaginatedArray(initialUrl, fetchPage, options = {}) {
        const result = await collectPages(initialUrl, async url => {
            const { data, linkHeader } = await fetchPage(url);
            return { data, next: extractNextLink(linkHeader) };
        }, options);
        return result.data;
    },
    MAX_PAGES
};

/**
 * [For Future AI]
 * - 只有 commits 在伺服器端同時傳入起訖時間，所有端點皆再於本機過濾。
 * - issues 包含 PR，須排除重複計數。pull.merged 驗收另以 mergedAt 判定。
 * - 分頁、時間欄位缺失等完整性狀態由 github-pagination.js 統一處理。
 */
