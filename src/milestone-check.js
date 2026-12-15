/**
 * __ai_context__
 * 模組角色：GCC Milestone Agent 的核心邏輯模組
 * 系統位置：CLI 入口(cli.js) → [本模組] → providers/ → rule-engine.js → 報告輸出
 * 核心職責：
 *   1. 透過 Provider 系統收集多形態證據（預設 GitHub REST API）
 *   2. 調用 rule-engine 進行 milestone 規則評估
 *   3. 計算加權分數並生成 Markdown/JSON/HTML 報告
 * 關鍵依賴：providers/（證據收集）, rule-engine.js, html-report.js
 */
import { buildFollowUp } from './follow-up.js';
import { plainReview } from './quick-start.js';
import { collectDeliveryEvidence } from './delivery-evidence.js';
import { evaluateDelivery, reviewChanges } from './delivery.js';
import crypto from 'node:crypto';
import { digest, makeBundle, ruleDefinitions, sealReport, verifyReport, SCHEMA_VERSION, DECISION_VERSION } from './evidence-bundle.js';
import { collectReportAttachments } from './report-attachments.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateMilestoneRules, loadRulesFromFile, recalculateRuleEval } from './rule-engine.js';
import { applyLlmSemanticEvaluation } from './llm-semantic.js';
import { renderHtmlReport } from './html-report.js';
import { collectFromProviders, flattenCounts, flattenLinks } from './providers/index.js';
import { PROVIDER_SOURCES, isIsoDate } from './providers/types.js';
import { buildCommunityHealth, computeTrend, formatCommunityHealthMarkdown } from './community-health.js';
import { saveSnapshot, loadPreviousSnapshot, snapshotPath } from './snapshot-store.js';
import { loadPhaseTimelineData, protectPhaseHistory } from './phase-reports.js';

// --- 評分權重常數 ---
// WHY: 各類型證據對 milestone 完成度的貢獻不同
//   - releases 權重最高(5)，因為發布是最具里程碑意義的成果
//   - PRs 權重次之(4)，因為 PR 代表已完成的功能單元
//   - commits 和 issues 權重較低(2)，因為單個 commit/issue 粒度較細
const WEIGHT_COMMITS = 2;
const WEIGHT_PULLS = 4;
const WEIGHT_ISSUES = 2;
const WEIGHT_RELEASES = 5;

// WHY: 活動分數與規則通過率的混合比例
//   - 活動分佔 60%，反映「有做事」的基本事實
//   - 規則通過率佔 40%，反映「做的事是否符合 milestone 目標」
const ACTIVITY_WEIGHT = 0.6;
const RULE_WEIGHT = 0.4;

// 完成狀態由必要驗收條件決定；分數僅保留為活動／證據參考。

// WHY: provider bonus 上限與分項配比
//   - 總 bonus 最多 +20 分，避免壓過 activity/rule 主分
//   - CI/Community 權重較高（各最多 8/6），npm/URL 為輔助信號（各最多 3）
const MAX_PROVIDER_BONUS = 20;
const BONUS_CI_MAX = 8;
const BONUS_COMMUNITY_MAX = 6;
const BONUS_NPM = 3;
const BONUS_URL_MAX = 3;

const SEMANTIC_MODE_HEURISTIC = 'heuristic';
const SEMANTIC_MODE_LLM = 'llm';
const DEFAULT_LLM_MODEL = 'gpt-5-mini';

/**
 * @typedef {'heuristic'|'llm'} SemanticMode
 */

function normalizeDate(input, key = 'since') {
  if (input == null || input === '') return null;
  const d = new Date(input);
  if (Number.isNaN(d.getTime()) || (!(input instanceof Date) && !isIsoDate(input))) {
    throw new Error(`Invalid --${key} date: ${input}`);
  }
  return d.toISOString();
}

function parseRepo(repo) {
  const [owner, name] = String(repo).split('/');
  if (!owner || !name) {
    throw new Error(`Invalid --repo format: ${repo}. Expected owner/name`);
  }
  return { owner, name };
}

/**
 * @param {string|undefined|null} mode
 * @returns {SemanticMode}
 */
function normalizeSemanticMode(mode) {
  const value = String(mode || SEMANTIC_MODE_HEURISTIC).trim().toLowerCase();
  if (value === SEMANTIC_MODE_HEURISTIC || value === SEMANTIC_MODE_LLM) {
    return value;
  }
  throw new Error(`Invalid --semantic-mode: ${mode}. Expected: ${SEMANTIC_MODE_HEURISTIC} | ${SEMANTIC_MODE_LLM}`);
}

function calculateProviderBonus(providerMeta = {}) {
  const breakdown = {
    ci: 0,
    community: 0,
    npm: 0,
    url: 0
  };

  const ciMeta = providerMeta[PROVIDER_SOURCES.GITHUB_ACTIONS];
  if (ciMeta?.totalRuns > 0 && Number.isFinite(ciMeta.successRate)) {
    const clampedRate = Math.max(0, Math.min(100, ciMeta.successRate));
    breakdown.ci = Math.round((clampedRate / 100) * BONUS_CI_MAX);
  }

  const communityMeta = providerMeta[PROVIDER_SOURCES.GITHUB_COMMUNITY];
  if (communityMeta && typeof communityMeta === 'object') {
    const stars = Number(communityMeta.stars || 0);
    const forks = Number(communityMeta.forks || 0);
    const contributors = Number(communityMeta.contributorCount || 0);
    const starScore = Math.min(2, Math.floor(stars / 25));
    const forkScore = Math.min(2, Math.floor(forks / 10));
    const contributorScore = Math.min(2, Math.floor(contributors / 5));
    breakdown.community = Math.min(BONUS_COMMUNITY_MAX, starScore + forkScore + contributorScore);
  }

  const npmMeta = providerMeta[PROVIDER_SOURCES.NPM_REGISTRY];
  if (npmMeta?.published === true) {
    breakdown.npm = BONUS_NPM;
  }

  const urlMeta = providerMeta[PROVIDER_SOURCES.URL_CHECKER];
  if (urlMeta?.totalChecked > 0 && Number.isFinite(urlMeta.reachableRate)) {
    const clampedRate = Math.max(0, Math.min(100, urlMeta.reachableRate));
    breakdown.url = Math.round((clampedRate / 100) * BONUS_URL_MAX);
  }

  const totalBonus = Math.min(
    MAX_PROVIDER_BONUS,
    breakdown.ci + breakdown.community + breakdown.npm + breakdown.url
  );

  return { totalBonus, breakdown };
}

function scoreEvidence({ commits, pulls, issues, releases, rulePassRate, providerBonus = 0, ruleEval, collectionComplete = true }) {
  // WHY: 加權求和反映不同證據類型對 milestone 的貢獻差異
  const activityRaw =
    commits * WEIGHT_COMMITS +
    pulls * WEIGHT_PULLS +
    issues * WEIGHT_ISSUES +
    releases * WEIGHT_RELEASES;
  const activityScore = Math.min(100, activityRaw);
  const baseScore = Math.round(activityScore * ACTIVITY_WEIGHT + rulePassRate * RULE_WEIGHT);
  const normalizedProviderBonus = Math.max(0, Number(providerBonus) || 0);
  const score = Math.min(100, Math.round(baseScore + normalizedProviderBonus));

  // 活動分數不再決定是否交付；必要規則預設為全部規則。
  const required = ruleEval?.rules.filter(rule => rule.required !== false);
  let status;
  if (!collectionComplete || (required && (!required.length || required.some(rule => rule.result.semantic.verdict === 'inconclusive')))) status = 'inconclusive';
  else if (required ? required.every(rule => rule.result.passed) : rulePassRate === 100) status = 'met';
  else if (required ? required.some(rule => rule.result.passed || rule.result.delivery && rule.result.semantic.verdict === 'partially_met') : rulePassRate > 0) status = 'partially_met';
  else status = 'not_met';

  return { score, status, activityScore, baseScore, providerBonus: normalizedProviderBonus };
}

/**
 * WHY: 解析 --providers CLI 參數
 * 支援逗號分隔的 provider 名稱清單，預設為 github-api
 *
 * @param {string|undefined} providersArg - CLI 傳入的 providers 字串
 * @returns {string[]}
 */
function parseProviders(providersArg) {
  if (!providersArg) {
    return [PROVIDER_SOURCES.GITHUB_API];
  }
  return providersArg.split(',').map((s) => s.trim()).filter(Boolean);
}

function listOrNone(items) {
  if (!items.length) return '- (none)\n';
  return items.map((url) => `- ${url}\n`).join('');
}

function deliveryMarkdown(plan, rules, evidence) {
  // 使用縮排程式碼區塊呈現原文，避免提案中的 Markdown 被解讀成外部內容。
  const plain = value => String(value).replace(/[\r\n]+/g, ' ');
  const changes = evidence.items.filter(i => i.type === 'delivery_diff').map(({ metadata: m, url }) =>
    `\n- PR #${m.number} · ${url}\n` + m.files.map(f =>
      `\n        [${f.kind}] ${plain(f.path)} +${f.additions} -${f.deletions} · ${f.unavailable ? 'unavailable' : f.lines.length + ' new lines'}`).join('')).join('\n');
  return `\n## Proposal review\n\n    ${plain(plan.source.ref)}\n    SHA-256 ${plan.source.sha256}\n    Confirmed plan ${plan.planHash}\n${changes}\n` +
    rules.map(({ id, condition: c, result }) => {
      const { gaps, notes } = result.delivery;
      const details = [c.text, 'Quote · ' + c.quote, [c.phase, c.amount, c.due].filter(Boolean).join(' · '),
        ...gaps, ...notes.map(n => 'AI · ' + n.note + ' ' + n.url)];
      return `\n### ${id} · ${result.semantic.verdict}\n\n` +
        details.filter(Boolean).map(v => '    ' + plain(v) + '\n').join('') +
        result.explainability.map(e => '\n    ' + plain(e.snippet) +
          (/^https:\/\/github\.com\/[^\s<>]+$/.test(e.url) ? '\n\n<' + e.url + '>\n' : '')).join('') + '\n';
    }).join('');
}

function buildRuleSection(ruleEval) {
  if (!ruleEval.rules.length) return '- No parseable rules from milestone text.\n';
  return `${ruleEval.rules.map((r) => {
    const icon = r.result.passed ? '✅' : r.result.semantic?.verdict === 'inconclusive' ? '❔' : '❌';
    const sourceTag = r.source ? ` [source: ${r.source}]` : '';
    const samples = r.result.sampleLinks.length
      ? r.result.sampleLinks.map((s) => `  - ${s.url} (matched: ${s.matchedKeywords.join(', ')})`).join('\n')
      : '  - (no matching evidence)';
    const explainability = r.result.explainability?.length
      ? r.result.explainability.map((x) => `  - [${x.source || 'unknown'}] "${x.snippet}" (${x.url})`).join('\n')
      : '  - (no explainability snippets)';
    const sem = r.result.semantic;
    const evaluation = r.result.evaluation;
    const semanticLine = sem
      ? `  - semantic: ${sem.verdict}, confidence=${sem.confidence}, semanticCoverage=${sem.semanticCoverage}%, keywordCoverage=${sem.keywordCoverage}%, sourceDiversity=${sem.sourceDiversity}\n  - rationale: ${sem.rationale}`
      : '  - semantic: n/a';
    return `- ${icon} ${r.id}: ${r.text}${sourceTag} (${r.required === false ? "optional" : "required"})\n  - Evidence IDs: ${(r.result.evidenceIds || []).slice(0, 3).join(", ") || "none"}\n${samples}\n${explainability}\n${semanticLine}${evaluation ? `\n  - evaluation: ${evaluation.method} / ${evaluation.status}` : ""}`;
  }).join('\n')}\n`;
}

function formatPhaseSection(phase) {
  if (!phase) return '';
  const dependsOn = phase.dependsOn?.length ? phase.dependsOn.join(', ') : '(none)';
  return `- Phase: ${phase.id}${phase.title ? ` (${phase.title})` : ''}\n` +
    `- Phase Dependencies: ${dependsOn}\n`;
}

function formatDependencyWarningsSection(dependencyWarnings = []) {
  return dependencyWarnings.length
    ? `\n## Dependency Warnings\n${dependencyWarnings.map((warning) => `- ⚠️ ${warning}`).join('\n')}\n`
    : '';
}

function formatTimelineSection(timeline = []) {
  if (!timeline.length) return '';
  const rows = timeline.map((p) => {
    const isCurrentText = p.isCurrent ? ' **(current)**' : '';
    const scoreText = p.score !== null ? `${p.score}/100` : 'N/A';
    const dateText = p.generatedAt ? p.generatedAt.slice(0, 10) : '-';
    const bold = p.isCurrent ? '**' : '';
    return `| ${bold}${p.id}${isCurrentText}${bold} | ${bold}${p.title || 'none'}${bold} | ${bold}${p.status}${bold} | ${bold}${scoreText}${bold} | ${bold}${dateText}${bold} |`;
  });
  return `\n## Phase Progress Timeline\n` +
    `| Phase ID | Title | Status | Score | Date |\n` +
    `|---|---|---|---|---|\n` +
    rows.join('\n') + '\n';
}

function formatComparisonSection(timeline = []) {
  const ranItems = timeline.filter((item) => item.status !== 'pending');
  if (ranItems.length < 2) return '';

  const formatDelta = (val, isPercent = false) => {
    if (val === null || val === undefined) return '-';
    const sign = val > 0 ? '+' : '';
    const suffix = isPercent ? '%' : '';
    return `${sign}${val}${suffix}`;
  };

  const headers = ['Metric', ...ranItems.map((item) => `${item.id}${item.isCurrent ? ' (current)' : ''}`), 'Latest Delta'];
  const separator = headers.map(() => '---');

  const currentItem = ranItems.find((item) => item.isCurrent) || ranItems[ranItems.length - 1];

  const makeRow = (label, valueExtractor, deltaExtractor) => {
    const vals = ranItems.map((item) => valueExtractor(item));
    const deltaVal = deltaExtractor(currentItem);
    return `| ${label} | ${vals.join(' | ')} | ${deltaVal} |`;
  };

  const rows = [];
  rows.push(makeRow('Overall Score',
    (item) => item.score !== null ? `${item.score}/100` : 'N/A',
    (item) => formatDelta(item.deltas?.score)
  ));
  rows.push(makeRow('Rule Pass Rate',
    (item) => item.rulePassRate !== null ? `${item.rulePassRate}%` : 'N/A',
    (item) => formatDelta(item.deltas?.rulePassRate, true)
  ));
  rows.push(makeRow('Commits',
    (item) => item.counts?.commits !== undefined && item.counts?.commits !== null ? String(item.counts.commits) : '-',
    (item) => formatDelta(item.deltas?.counts?.commits)
  ));
  rows.push(makeRow('Pull Requests',
    (item) => item.counts?.pulls !== undefined && item.counts?.pulls !== null ? String(item.counts.pulls) : '-',
    (item) => formatDelta(item.deltas?.counts?.pulls)
  ));
  rows.push(makeRow('Issues',
    (item) => item.counts?.issues !== undefined && item.counts?.issues !== null ? String(item.counts.issues) : '-',
    (item) => formatDelta(item.deltas?.counts?.issues)
  ));
  rows.push(makeRow('Releases',
    (item) => item.counts?.releases !== undefined && item.counts?.releases !== null ? String(item.counts.releases) : '-',
    (item) => formatDelta(item.deltas?.counts?.releases)
  ));

  const hasCommunity = ranItems.some((item) => item.community && (item.community.stars !== null || item.community.contributors !== null));
  if (hasCommunity) {
    rows.push(makeRow('Stars',
      (item) => item.community?.stars !== null && item.community?.stars !== undefined ? String(item.community.stars) : '-',
      (item) => formatDelta(item.deltas?.community?.stars)
    ));
    rows.push(makeRow('Forks',
      (item) => item.community?.forks !== null && item.community?.forks !== undefined ? String(item.community.forks) : '-',
      (item) => formatDelta(item.deltas?.community?.forks)
    ));
    rows.push(makeRow('Contributors',
      (item) => item.community?.contributors !== null && item.community?.contributors !== undefined ? String(item.community.contributors) : '-',
      (item) => formatDelta(item.deltas?.community?.contributors)
    ));
  }

  return `\n## Cross-Phase Progress Comparison\n` +
    `| ${headers.join(' | ')} |\n` +
    `| ${separator.join(' | ')} |\n` +
    rows.join('\n') + '\n';
}

function requiredStats(ruleEval) {
  const required = ruleEval.rules.filter(rule => rule.required !== false);
  return { passed: required.filter(rule => rule.result.passed).length, total: required.length };
}

function buildReport({
  repo,
  milestone,
  phase,
  dependencyWarnings = [],
  timeline = [],
  since, until, runId, replayOf,
  profile,
  providers,
  score,
  status,
  activityScore,
  baseScore,
  providerBonus,
  providerBonusBreakdown,
  semanticMode,
  semanticWarnings,
  counts,
  links,
  ruleEval,
  collection,
  providerErrors,
  communityHealthMarkdown, proposalSection, plainSection, followUp
}) {
  // WHY: 如果有 provider 收集失敗，在報告中標記
  const required = requiredStats(ruleEval);
  const errorSection = providerErrors?.length
    ? `\n## Provider Errors\n${providerErrors.map((e) => `- ⚠️ Provider "${e.provider}" failed: ${e.message}`).join('\n')}\n`
    : '';

  return `# Milestone Verification Report\n\n` +
    `- Repo: ${repo}\n` +
    `- Milestone: ${proposalSection ? milestone.replace(/[\r\n]/g, " ").replace(/[<>[\]!*_`]/g, "\\$&") : milestone}\n` +
    `- Profile: ${profile || 'none'}\n` +
    `- Providers: ${providers.join(', ')}\n` +
    `- Since: ${since ?? 'N/A'}\n` +
    `- Until: ${until ?? 'N/A'}\n` +
    `- Run ID: ${runId || 'N/A'}\n` +
    (replayOf ? `- Offline replay of: ${replayOf}\n` : '') +
    (profile === 'gcc-allocation' ? '- Technical checks only: merged PR and successful CI. Eight prompts require human review before allocation.\n' : '') +
    `- Result: **${status}**\n` +
    `- Collection: ${collection?.status || 'complete'}${collection?.missingSources?.length ? ` (missing: ${collection.missingSources.join(', ')})` : ''}\n` +
    '- Human review: not_reviewed\n' +
    `- Reference Score: **${score}/100** (does not determine completion)\n` +
    `- Activity Score: ${activityScore}/100\n` +
    `- Base Score (activity + rules): ${baseScore}/100\n` +
    `- Provider Bonus: +${providerBonus} (ci:${providerBonusBreakdown.ci}, community:${providerBonusBreakdown.community}, npm:${providerBonusBreakdown.npm}, url:${providerBonusBreakdown.url})\n` +
    `- Semantic Mode: ${semanticMode}\n` +
    `${semanticWarnings?.length ? `- Semantic Warnings: ${semanticWarnings.join(' | ')}\n` : ''}` +
    formatPhaseSection(phase) +
    `- Required checks passed: ${required.passed}/${required.total}\n` +
    `- Rule Pass Rate: ${ruleEval.passRate}% (${ruleEval.passed}/${ruleEval.total}, including optional)\n\n` +
    (followUp?.reviewer.length ? '## 評審先查證\n\n' + followUp.reviewer.map(line => '    ' + line).join('\n') + '\n\n' : '') +
    (followUp?.text ? '## 團隊補件清單（草稿）\n\n' + followUp.text.replace(/^./gm, '    $&') + '\n\n' : '') +
    (plainSection ? `## ${plainSection.title} · ${plainSection.result}\n\n${plainSection.counts}\n\n${plainSection.note}\n\n` +
      plainSection.rows.map(row => '    ' + [row.label, row.title, row.next].join(' · ').replace(/[\r\n]+/g, ' ')).join('\n') + '\n\n' : '') +
    `## Evidence Summary\n` +
    `- Commits counted: ${counts.commits}\n` +
    `- Pull requests counted: ${counts.pulls}\n` +
    `- Issues counted: ${counts.issues}\n` +
    `- Releases counted: ${counts.releases}\n` +
    formatDependencyWarningsSection(dependencyWarnings) +
    formatTimelineSection(timeline) +
    formatComparisonSection(timeline) +
    errorSection +
    `\n## Evidence Links (sample)\n` +
    `### Commits\n${listOrNone(links.commits)}` +
    `### Pull Requests\n${listOrNone(links.pulls)}` +
    `### Issues\n${listOrNone(links.issues)}` +
    `### Releases\n${listOrNone(links.releases)}` +
    (proposalSection || `\n## Rule Evaluation\n${buildRuleSection(ruleEval)}\n`) +
    communityHealthMarkdown +
    `\n## Risk Notes\n` +
    `- Semantic evaluation defaults to heuristic mode; optional LLM mode should still be human-reviewed.\n` +
    `- Keep human final approval (human-in-the-loop) before any fund allocation decision.\n`;
}

function buildJsonReport({
  repo,
  milestone,
  phase,
  dependencyWarnings = [],
  timeline = [],
  sinceIso,
  profile,
  providers,
  score,
  status,
  activityScore,
  baseScore,
  providerBonus,
  providerBonusBreakdown,
  semanticMode,
  semanticWarnings,
  counts,
  ruleEval,
  links,
  collection,
  providerErrors,
  providerMeta,
  communityHealth
}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    decisionVersion: DECISION_VERSION,
    collection: collection || { status: 'complete', providers: {}, missingSources: [] },
    reviewStatus: 'not_reviewed',
    generatedAt: new Date().toISOString(),
    repo,
    milestone,
    phase: phase || null,
    dependencyWarnings: dependencyWarnings || [],
    timeline: timeline || [],
    profile: profile || null,
    providers,
    since: sinceIso,
    status,
    score,
    activityScore,
    baseScore,
    providerBonus,
    providerBonusBreakdown,
    semanticMode,
    semanticWarnings: semanticWarnings || [],
    rulePassRate: ruleEval.passRate,
    requiredStats: requiredStats(ruleEval),
    ruleStats: { passed: ruleEval.passed, total: ruleEval.total },
    evidenceCounts: counts,
    evidenceLinks: links,
    rules: ruleEval.rules,
    providerErrors: providerErrors || [],
    providerMeta: providerMeta || {},
    communityHealth: communityHealth || {}
  };
}

function resolveProfileRulesFile(profile) {
  if (!profile) return null;

  // WHY: 使用 import.meta.url 解析路徑，確保在任意工作目錄下都能找到內建 profile
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const builtIn = {
    'gcc-allocation': path.join(__dirname, '..', 'profiles', 'gcc-allocation.yaml')
  };
  const found = builtIn[profile];
  if (!found) {
    throw new Error(`Unknown profile: ${profile}. Available: ${Object.keys(builtIn).join(', ')}`);
  }
  return found;
}

export async function runMilestoneCheck(options, deliveryPlan) {
  const {
    repo, milestone, since, until, rulesFile, profile, providers, twitterHandle, contractAddress,
    etherscanUrl, articleUrls, discordInvite, telegramGroup, llmModel, phase
  } = options;
  const startedAt = new Date().toISOString();
  const runId = crypto.randomUUID();
  const sinceIso = normalizeDate(since);
  const untilIso = normalizeDate(until, 'until');
  if (sinceIso && untilIso && Date.parse(sinceIso) > Date.parse(untilIso)) {
    throw new Error('--since must be on or before --until');
  }
  const { owner, name } = parseRepo(repo);
  const semanticMode = normalizeSemanticMode(options.semanticMode);
  const effectiveRulesFile = rulesFile || resolveProfileRulesFile(profile);
  const rules = effectiveRulesFile ? await loadRulesFromFile(effectiveRulesFile) : null;
  // 只推導內建範本的必要來源，不代替使用者啟用自訂規則涉及的外部服務。
  const builtIn = !rulesFile && profile === 'gcc-allocation';
  const providerNames = builtIn && !providers
    ? [...new Set(rules.filter(r => r.required && r.source).map(r => r.source))]
    : [...new Set(parseProviders(providers))];
  const screenshotDir = path.join(path.dirname(path.resolve(options.out || 'report.md')), 'assets', runId);
  const sources = { twitterHandle, contractAddress, etherscanUrl, articleUrls, discordInvite, telegramGroup };
  const config = {
    ...(deliveryPlan && { deliveryPlan }),
    repo, milestone, phase: phase || null, since: sinceIso, until: untilIso,
    profile: rulesFile ? null : profile || null, providers: providerNames, semanticMode,
    llmModel: semanticMode === SEMANTIC_MODE_LLM ? llmModel || DEFAULT_LLM_MODEL : null,
    dependencyPolicy: options.dependencyPolicy || 'warn', sourceOptionsHash: digest(sources)
  };
  const raw = await collectFromProviders(providerNames, {
    owner, name, sinceIso, untilIso, token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
    options: {
      ...sources, screenshotDir, etherscanApiKey: process.env.ETHERSCAN_API_KEY,
      articleUrls: articleUrls ? articleUrls.split(',').map(u => u.trim()).filter(Boolean) : []
    }
  });
  if (deliveryPlan) await collectDeliveryEvidence(raw, deliveryPlan, config);
  const images = await collectReportAttachments(raw, screenshotDir);
  const evidence = makeBundle(raw, { runId, startedAt, attachments: images.attachments });
  return evaluateRun({ options, runId, evidence, config, rules, images });
}

export async function replayReport(options) {
  const allowed = new Set(['replay', 'rulesFile', 'out', 'jsonOut', 'htmlOut']);
  for (const key of Object.keys(options)) {
    if (!allowed.has(key)) throw new Error('Unsupported replay option: ' + key);
  }
  const original = JSON.parse(await fs.readFile(options.replay, 'utf8'));
  verifyReport(original);
  if (original.config.deliveryPlan && options.rulesFile) throw new Error('Cannot replace a confirmed proposal with generic rules');
  const runId = crypto.randomUUID();
  const rules = options.rulesFile ? await loadRulesFromFile(options.rulesFile) : ruleDefinitions(original.rules);
  const config = { ...original.config };
  if (options.rulesFile) {
    config.profile = null;
    if (config.semanticMode === 'llm' && rules.some(r => !r.condition)) {
      throw new Error('Offline replay cannot request new LLM judgments. Use structured rules.');
    }
  }
  const outputs = {
    ...options, out: options.out || 'replay-' + runId + '.md',
    jsonOut: options.jsonOut || 'replay-' + runId + '.json'
  };
  // 在寫入前檢查所有輸出。實際建立時也使用 wx，避免覆寫原始報告。
  for (const target of [outputs.out, outputs.jsonOut, outputs.htmlOut].filter(Boolean)) {
    const exists = await fs.lstat(target).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (exists) throw new Error('Replay requires a new output path: ' + target);
  }
  return evaluateRun({
    options: outputs, runId, evidence: original.evidenceBundle, config, rules, original,
    images: { attachments: original.attachments, warnings: original.attachmentWarnings }
  });
}

async function evaluateRun({ options, runId, evidence, config, rules, images, original }) {
  const { repo, milestone, providers, since, until, profile, semanticMode, llmModel } = config;
  const { phase, dependencyWarnings = [], phaseJsonOut, reportsDir = 'reports', milestones } = options;
  const counts = flattenCounts(evidence.counts);
  const links = flattenLinks(evidence.links);
  const plan = config.deliveryPlan;
  let ruleEval;
  let effectiveSemanticMode = SEMANTIC_MODE_HEURISTIC;
  let semanticWarnings = [];
  if (plan) {
    const notes = original ? original.rules.flatMap(r => r.result.delivery.notes)
      : semanticMode === SEMANTIC_MODE_LLM ? await reviewChanges(plan, evidence, llmModel) : [];
    ruleEval = evaluateDelivery(plan, evidence, notes, until);
    effectiveSemanticMode = semanticMode === SEMANTIC_MODE_LLM ? 'llm' : 'structured';
  } else {
    ruleEval = evaluateMilestoneRules(milestone, evidence.items, rules, { sinceIso: since, untilIso: until });
  }
  if (!plan && semanticMode === SEMANTIC_MODE_LLM && original && !options.rulesFile) {
    // 只帶入舊的模型註解。結構化結果與每一條規則的通過狀態重新計算。
    effectiveSemanticMode = original.semanticMode;
    semanticWarnings = original.semanticWarnings;
    for (const [index, rule] of ruleEval.rules.entries()) {
      const saved = original.rules[index].result;
      rule.result.evaluation = saved.evaluation;
      if (!rule.condition) rule.result.semantic = saved.semantic;
    }
  } else if (!plan && semanticMode === SEMANTIC_MODE_LLM) {
    const result = await applyLlmSemanticEvaluation(ruleEval, {
      apiKey: original ? '' : process.env.OPENAI_API_KEY || '', model: llmModel, milestone
    });
    ruleEval = result.ruleEval;
    semanticWarnings = result.warnings;
    effectiveSemanticMode = result.mode;
  }

  const missingSources = [...new Set(ruleEval.rules.filter(r => r.required && r.source && !providers.includes(r.source)).map(r => r.source))];
  const collection = {
    status: evidence.errors.length || missingSources.length ? 'incomplete' : 'complete',
    providers: evidence.statuses, missingSources
  };
  ruleEval = recalculateRuleEval({ ...ruleEval, rules: ruleEval.rules.map(rule => {
    if (!rule.source || ['complete', 'empty'].includes(evidence.statuses[rule.source])) return rule;
    return { ...rule, result: { ...rule.result, semantic: { ...rule.result.semantic, verdict: 'inconclusive',
      confidence: 0, rationale: 'The evidence source was unavailable or incomplete.' } } };
  }) });
  const bonusInfo = calculateProviderBonus(evidence.providerMeta);
  const scores = scoreEvidence({
    ...counts, rulePassRate: ruleEval.passRate, providerBonus: bonusInfo.totalBonus,
    ruleEval, collectionComplete: collection.status === 'complete'
  });
  const { score, status } = scores;
  const communityHealth = buildCommunityHealth(evidence.providerMeta);
  const previous = original ? null : await loadPreviousSnapshot(repo);
  const communityHealthMarkdown = formatCommunityHealthMarkdown(communityHealth, computeTrend(communityHealth, previous?.communityHealth));
  const timeline = original ? [] : await loadPhaseTimelineData({
    reportsDir, repo, milestonesConfig: milestones,
    currentPhasePayload: { repo, phase: phase || null, score, status, generatedAt: new Date().toISOString(),
      rulePassRate: ruleEval.passRate, evidenceCounts: counts, communityHealth }
  });
  const shared = {
    repo, milestone, phase, dependencyWarnings, timeline, profile, providers, since, until, runId,
    replayOf: original?.runId || null, ...scores, providerBonusBreakdown: bonusInfo.breakdown,
    semanticMode: effectiveSemanticMode, semanticWarnings, counts, links, ruleEval,
    collection, providerErrors: evidence.errors
  };
  const payload = buildJsonReport({ ...shared, sinceIso: since, providerMeta: evidence.providerMeta, communityHealth });
  Object.assign(payload, { runId, until, replayOf: shared.replayOf, attachments: images.attachments, attachmentWarnings: images.warnings });
  if (original) {
    payload.originalReportHash = original.reportHash;
    payload.comparison = { rulesChanged: original.rulesHash !== digest(ruleDefinitions(ruleEval.rules)),
      previousStatus: original.status, previousScore: original.score };
    if (!options.rulesFile && (original.status !== status || original.score !== score || digest(original.rules) !== digest(ruleEval.rules))) {
      throw new Error('Offline replay differs from the recorded decision. Check the engine version.');
    }
  }
  // 自訂 JSON 可能也在 reportsDir。只有最後發布的正式檔可作為相依依據。
  if (phaseJsonOut) payload.phaseArchive = path.basename(phaseJsonOut);
  const review = plainReview({ ...payload, config });
  if (review) payload.plainReview = review;
  if (plan) payload.followUp = buildFollowUp({ ...payload, config });
  sealReport(payload, evidence, config);
  const report = buildReport({ ...shared, communityHealthMarkdown,
    followUp: payload.followUp, plainSection: review, proposalSection: plan && deliveryMarkdown(plan, ruleEval.rules, evidence) }) +
    (images.attachments.length ? '\n## Visual Evidence\n' + images.attachments.map(a => `![${a.source || 'screenshot'}](${a.url})`).join('\n') : '') +
    (images.warnings.length ? '\n## Attachment Warnings\n' + images.warnings.join('\n') : '');

  const reportPath = path.resolve(options.out || 'report.md');
  const htmlReportPath = options.htmlOut ? path.resolve(options.htmlOut) : null;
  const automaticArchive = !options.jsonOut && !phaseJsonOut;
  const jsonReportPath = path.resolve(options.jsonOut || phaseJsonOut || path.join('.gcc-milestone', 'runs', runId + '.json'));
  const archive = phaseJsonOut && path.resolve(phaseJsonOut);
  const write = async (file, data, exclusive = false) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data, { encoding: 'utf8', flag: original || exclusive ? 'wx' : 'w' });
  };
  const serialized = JSON.stringify(payload, null, 2);
  const recordSnapshot = !original && collection.status === 'complete' && (!plan || status !== 'inconclusive');
  if (!original) {
    // 自訂目的地可能就是最近一次正式驗證的 JSON（含不同副檔名的連結）。
    // 即使本次後續輸出失敗，也不能讓前一期的失敗紀錄消失。
    const snapshot = recordSnapshot && snapshotPath(repo);
    for (const file of [reportPath, htmlReportPath, jsonReportPath, snapshot].filter(Boolean)) {
      await protectPhaseHistory(file);
    }
  }
  await write(reportPath, report);
  if (htmlReportPath) await write(htmlReportPath, renderHtmlReport(payload));
  if (jsonReportPath !== archive) await write(jsonReportPath, serialized, automaticArchive);
  if (recordSnapshot) await saveSnapshot(repo, { score, status, communityHealth, counts });
  // 正式分期檔最後才建立，避免失敗執行放行下一期，亦不得覆寫歷史檔。
  if (archive) await write(archive, serialized, true);

  return {
    summary: `[${status}] ${repo} milestone score ${score}/100 (activity:${scores.activityScore} required:${payload.requiredStats.passed}/${payload.requiredStats.total} rules:${ruleEval.passRate}% commits:${counts.commits} prs:${counts.pulls} issues:${counts.issues} releases:${counts.releases})`,
    reportPath, jsonReportPath, htmlReportPath, payload,
    exitCode: status === 'inconclusive' ? 2 : 0
  };
}

export const _internal = {
  scoreEvidence,
  calculateProviderBonus,
  normalizeDate,
  parseRepo,
  parseProviders,
  normalizeSemanticMode,
  buildReport,
  buildJsonReport
};

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - 活動分數與完成判定分開；必要規則全部確定通過才可 met，缺資料是 inconclusive
 *    - --rules-file 優先於 --profile，兩者不會合併
 *    - Provider 系統透過 collectFromProviders 並行收集，單個失敗不阻塞其他
 * 2. 潛在邊界情況：
 *    - flattenCounts 只合併已知的 4 個 key，新 provider 類型需擴展 scoreEvidence
 *    - providerErrors 會出現在 JSON 和 Markdown 報告中
 *    - 所有 provider 都失敗時，evidence.items 為空但不會拋錯
 * 3. 模組依賴：
 *    - providers/（collectFromProviders, flattenCounts, flattenLinks）
 *    - rule-engine.js（evaluateMilestoneRules, loadRulesFromFile, recalculateRuleEval）
 *    - html-report.js（renderHtmlReport）
 *    - profiles/*.yaml（內建規則集）
 */
