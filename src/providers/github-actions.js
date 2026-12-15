/**
 * __ai_context__
 * 模組角色：GitHub Actions Evidence Provider — 收集 CI/CD workflow runs 狀態
 * 系統位置：providers/index.js → [本模組] → types.js
 * 核心職責：
 *   1. 呼叫 GitHub Actions API 取得最近的 workflow runs
 *   2. 計算成功率、最近一次運行狀態
 *   3. 轉換為 EvidenceItem 格式
 */
import { EVIDENCE_TYPES, PROVIDER_SOURCES, makeTimeFilter } from './types.js';
import { collectRestPages, paginationMetadata, selectEvents } from './github-pagination.js';

const GITHUB_API = 'https://api.github.com';
const PAGE_SIZE = 100;

/**
 * @type {import('./types.js').ProviderDefinition}
 */
const githubActionsProvider = {
    name: PROVIDER_SOURCES.GITHUB_ACTIONS,
    types: [EVIDENCE_TYPES.CI_RUN],

    /**
     * WHY: 收集 GitHub Actions workflow runs 作為 CI/CD 健康度的證據
     * 計算成功率和最近運行狀態，讓規則引擎可以匹配 CI 相關關鍵字
     */
    async collect({ owner, name, sinceIso, untilIso, token }) {
        const inWindow = makeTimeFilter(sinceIso, untilIso);
        const url = new URL(`${GITHUB_API}/repos/${owner}/${name}/actions/runs`);
        url.searchParams.set('per_page', PAGE_SIZE);
        url.searchParams.set('status', 'completed');
        // 伺服器端先依 UTC 日期縮小查詢，再以原始時間精度篩選兩端。
        if (sinceIso || untilIso) {
            const day = iso => new Date(iso).toISOString().slice(0, 10);
            const created = sinceIso && untilIso
                ? `${day(sinceIso)}..${day(untilIso)}`
                : sinceIso ? `>=${day(sinceIso)}` : `<=${day(untilIso)}`;
            url.searchParams.set('created', created);
        }
        const runsRaw = await collectRestPages(url.href, token, { resourceName: 'runs', field: 'workflow_runs' });
        const runs = selectEvents(runsRaw, inWindow, run => run.created_at);

        const successCount = runs.filter((r) => r.conclusion === 'success').length;
        const failureCount = runs.filter((r) => r.conclusion === 'failure').length;
        const successRate = runs.length > 0 ? Math.round((successCount / runs.length) * 100) : 0;

        const source = PROVIDER_SOURCES.GITHUB_ACTIONS;

        const items = runs.map((r) => ({
            type: EVIDENCE_TYPES.CI_RUN,
            source,
            title: `${r.name || 'Workflow'}: ${r.conclusion || 'unknown'}`,
            body: `Workflow "${r.name}" run #${r.run_number} — ${r.conclusion} (${r.head_branch})`,
            url: r.html_url,
            metadata: {
                eventAt: r.created_at,
                status: r.conclusion, workflow: r.name, event: r.event,
                headSha: r.head_sha, completed: r.status === 'completed',
                createdAt: r.created_at, updatedAt: r.updated_at, startedAt: r.run_started_at,
                branch: r.head_branch,
                runNumber: r.run_number
            }
        }));

        return {
            items,
            counts: { ci_runs: runs.length },
            links: { ci_runs: runs.slice(0, 5).map((r) => r.html_url) },
            metadata: {
                totalRuns: runs.length,
                successCount,
                failureCount,
                successRate,
                ...paginationMetadata({ runs: runsRaw })
            }
        };
    }
};

export default githubActionsProvider;

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - 僅收集 completed 狀態的 runs（排除 in_progress/queued）
 *    - 驗收與統計使用相同的完整區間資料，只有展示連結限制 5 筆
 * 2. 潛在邊界情況：
 *    - 沒有 GitHub Actions 的 repo 會回傳空陣列（不會拋錯）
 *    - 需要 repo 層級的 actions 讀取權限
 * 3. 模組依賴：
 *    - types.js（makeTimeFilter, EVIDENCE_TYPES, PROVIDER_SOURCES）
 */
