/**
 * __ai_context__
 * 模組角色：Milestone phase 報表路徑與歷史 dependency lookup 工具
 * 系統位置：cli/config-loader → [本模組] → milestone-check
 * 核心職責：
 *   1. 解析 phase mode 的預設輸出路徑
 *   2. 掃描 reportsDir 裡的 phase-aware JSON report
 *   3. 對 dependsOn 產生 non-blocking dependency warnings
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { SCHEMA_VERSION, DECISION_VERSION, verifyReport } from './evidence-bundle.js';

const ACCEPTABLE_DEPENDENCY_STATUSES = new Set(['met', 'partially_met']);
const DECISIONS_BY_SCHEMA = new Map([
  [2, 'required-structured-v1'],
  [SCHEMA_VERSION, DECISION_VERSION]
]);

function strictDependencyIssue(report) {
  const expected = DECISIONS_BY_SCHEMA.get(report.schemaVersion);
  if (!expected || report.decisionVersion !== expected) return 'unsupported schemaVersion or decisionVersion';
  const collection = report.collection;
  if (collection?.status !== 'complete' || collection.missingSources?.length || report.providerErrors?.length) {
    return 'incomplete collection';
  }
  const statuses = collection.providers || {};
  if (Object.values(statuses).some(status => !['complete', 'empty'].includes(status)) ||
      (Array.isArray(report.providers) && report.providers.some(source => !Object.hasOwn(statuses, source)))) {
    return 'incomplete provider data';
  }
  const required = Array.isArray(report.rules) && report.rules.filter(rule => rule?.required !== false);
  if (!required?.length || required.some(rule =>
    !rule?.condition || rule.result?.verification !== 'structured' || rule.result?.passed !== true ||
    rule.result?.semantic?.verdict !== 'met' || statuses[rule.source] !== 'complete')) {
    return 'no verifiable passing required rules';
  }
  if (report.schemaVersion === SCHEMA_VERSION) {
    try {
      verifyReport(report);
    } catch (error) {
      return `invalid evidence bundle (${error.message})`;
    }
  }
  return null;
}

function safeReportSlug(value) {
  return String(value ?? '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'unknown';
}

function parseGeneratedAt(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

function compareCandidates(a, b) {
  if (a.time !== b.time) return b.time - a.time;
  return a.file.localeCompare(b.file);
}

export function formatPhaseTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export function resolvePhaseOutputPaths({
  cwd = process.cwd(),
  reportsDir = 'reports',
  repo,
  phaseId,
  timestamp = formatPhaseTimestamp(),
  out,
  jsonOut,
  htmlOut
}) {
  const resolvedReportsDir = path.resolve(cwd, reportsDir || 'reports');
  const base = `${safeReportSlug(repo)}-${safeReportSlug(phaseId)}-${timestamp}`;
  const defaultOut = path.join(resolvedReportsDir, `${base}.md`);
  const defaultJsonOut = path.join(resolvedReportsDir, `${base}.json`);
  const defaultHtmlOut = path.join(resolvedReportsDir, `${base}.html`);

  return {
    reportsDir: resolvedReportsDir,
    out: out ? path.resolve(cwd, out) : defaultOut,
    jsonOut: jsonOut ? path.resolve(cwd, jsonOut) : defaultJsonOut,
    htmlOut: htmlOut ? path.resolve(cwd, htmlOut) : defaultHtmlOut,
    phaseJsonOut: defaultJsonOut
  };
}

async function readReportCandidate(file) {
  const stat = await fs.stat(file);
  const raw = await fs.readFile(file, 'utf8');
  return {
    file,
    mtimeMs: stat.mtimeMs,
    payload: JSON.parse(raw)
  };
}

export async function protectPhaseHistory(file) {
  let previous;
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return;
    if (path.extname(file).toLowerCase() !== '.json' && stat.nlink === 1 && !(await fs.lstat(file)).isSymbolicLink()) return;
    previous = JSON.parse(await fs.readFile(file, 'utf8'));
    // 可重複更新自訂匯出檔。硬連結可能同時指向正式檔，必須保護。
    if (typeof previous?.phaseArchive === 'string' && stat.nlink === 1) {
      const name = path.basename(await fs.realpath(file));
      if (name.toLowerCase() !== previous.phaseArchive.toLowerCase()) return;
    }
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return;
    throw error;
  }
  if (previous?.phase?.id && previous.repo && previous.generatedAt && previous.replayOf == null) {
    throw new Error('Cannot overwrite a phase report: ' + file);
  }
}

function isOfficialReport(payload, name) {
  return payload?.replayOf == null && (payload?.phaseArchive == null || payload.phaseArchive === name);
}

function candidateWithTime(candidate, warnings) {
  const generatedAtTime = parseGeneratedAt(candidate.payload?.generatedAt);
  if (generatedAtTime !== null) {
    return { ...candidate, time: generatedAtTime };
  }

  warnings.push(`Report ${candidate.file} has missing or invalid generatedAt; using file mtime.`);
  return { ...candidate, time: candidate.mtimeMs };
}

export async function detectDependencyWarnings({ reportsDir = 'reports', repo, phase, requireMet = false }) {
  const warnings = [];
  const dependencies = phase?.dependsOn || [];
  if (!dependencies.length) return [];

  let entries;
  try {
    entries = await fs.readdir(reportsDir, { withFileTypes: true });
  } catch {
    if (!dependencies.length) return [];
    return dependencies.map((dependencyId) => (
      `Phase ${phase.id} depends on ${dependencyId}, but reportsDir does not exist or cannot be read: ${reportsDir}`
    ));
  }

  // v3 報告含完整證據及圖片。逐檔挑出最新相依報告，避免保留整個歷史目錄。
  const latestById = new Map();
  for (const entry of entries) {
    if (!entry.isFile() || path.extname(entry.name) !== '.json') continue;
    const file = path.join(reportsDir, entry.name);
    try {
      const candidate = await readReportCandidate(file);
      const payload = candidate.payload;
      const id = payload?.phase?.id;
      if (payload?.repo !== repo || !isOfficialReport(payload, entry.name) || !dependencies.includes(id)) continue;
      const timed = candidateWithTime(candidate, warnings);
      const previous = latestById.get(id);
      if (!previous || compareCandidates(timed, previous) < 0) latestById.set(id, timed);
    } catch {
      warnings.push(`Skipping invalid JSON report: ${file}`);
    }
  }

  for (const dependencyId of dependencies) {
    const latest = latestById.get(dependencyId);
    if (!latest) {
      warnings.push(`Phase ${phase.id} depends on ${dependencyId}, but no prior result was found in reportsDir.`);
      continue;
    }

    if (requireMet ? latest.payload?.status !== 'met' : !ACCEPTABLE_DEPENDENCY_STATUSES.has(latest.payload?.status)) {
      warnings.push(`Phase ${phase.id} depends on ${dependencyId}, but latest result is not met: ${latest.payload?.status || 'unknown'}.`);
    } else if (requireMet) {
      const issue = strictDependencyIssue(latest.payload);
      if (issue) warnings.push(`Phase ${phase.id} depends on ${dependencyId}, but its latest report has ${issue}. Run ${dependencyId} again.`);
    }
  }

  return warnings;
}

export async function loadPhaseTimelineData({
  reportsDir = 'reports',
  repo,
  currentPhasePayload = null,
  milestonesConfig = null
}) {
  const warnings = [];
  const timelineMap = new Map();

  let entries;
  try {
    entries = await fs.readdir(reportsDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  const phaseLatestReport = new Map();
  for (const entry of entries) {
    if (!entry.isFile() || path.extname(entry.name) !== '.json') continue;
    let candidate;
    try {
      candidate = await readReportCandidate(path.join(reportsDir, entry.name));
    } catch {
      continue;
    }
    const payload = candidate.payload;
    if (payload?.repo !== repo || !payload?.phase?.id || !isOfficialReport(payload, entry.name)) continue;
    // 時間軸只需要摘要，不必保留圖片、原文或巢狀歷史。
    const { phase, status, score, generatedAt, rulePassRate, evidenceCounts, communityHealth } = payload;
    candidate.payload = { phase, status, score, generatedAt, rulePassRate, evidenceCounts, communityHealth };
    const phaseId = payload.phase.id;
    const itemWithTime = candidateWithTime(candidate, warnings);

    const existing = phaseLatestReport.get(phaseId);
    if (!existing || compareCandidates(itemWithTime, existing) < 0) {
      phaseLatestReport.set(phaseId, itemWithTime);
    }
  }

  for (const [phaseId, latest] of phaseLatestReport.entries()) {
    const p = latest.payload;
    timelineMap.set(phaseId, {
      id: phaseId,
      title: p.phase.title || null,
      score: p.score ?? null,
      status: p.status || 'not_met',
      generatedAt: p.generatedAt || null,
      isCurrent: false,
      rulePassRate: p.rulePassRate ?? null,
      counts: p.evidenceCounts || null,
      community: p.communityHealth ? {
        stars: p.communityHealth.github?.stars ?? p.communityHealth.stars ?? null,
        forks: p.communityHealth.github?.forks ?? p.communityHealth.forks ?? null,
        contributors: p.communityHealth.github?.contributors ?? p.communityHealth.contributorCount ?? null
      } : null
    });
  }

  if (currentPhasePayload && currentPhasePayload.phase) {
    const curPhaseId = typeof currentPhasePayload.phase === 'string'
      ? currentPhasePayload.phase
      : currentPhasePayload.phase.id;
    if (curPhaseId) {
      const curPhaseTitle = typeof currentPhasePayload.phase === 'object'
        ? currentPhasePayload.phase.title
        : null;
      timelineMap.set(curPhaseId, {
        id: curPhaseId,
        title: curPhaseTitle || null,
        score: currentPhasePayload.score ?? null,
        status: currentPhasePayload.status || 'not_met',
        generatedAt: currentPhasePayload.generatedAt || new Date().toISOString(),
        isCurrent: true,
        rulePassRate: currentPhasePayload.rulePassRate ?? null,
        counts: currentPhasePayload.evidenceCounts || null,
        community: currentPhasePayload.communityHealth ? {
          stars: currentPhasePayload.communityHealth.github?.stars ?? currentPhasePayload.communityHealth.stars ?? null,
          forks: currentPhasePayload.communityHealth.github?.forks ?? currentPhasePayload.communityHealth.forks ?? null,
          contributors: currentPhasePayload.communityHealth.github?.contributors ?? currentPhasePayload.communityHealth.contributorCount ?? null
        } : null
      });
    }
  }

  const result = [];
  if (Array.isArray(milestonesConfig) && milestonesConfig.length) {
    for (const config of milestonesConfig) {
      if (!config || !config.id) continue;
      const phaseId = config.id;
      const existing = timelineMap.get(phaseId);
      if (existing) {
        if (config.title) {
          existing.title = config.title;
        }
        result.push(existing);
      } else {
        result.push({
          id: phaseId,
          title: config.title || null,
          score: null,
          status: 'pending',
          generatedAt: null,
          isCurrent: false,
          rulePassRate: null,
          counts: null,
          community: null
        });
      }
    }
  } else {
    const sorted = [...timelineMap.values()].sort((a, b) => {
      const timeA = a.generatedAt ? Date.parse(a.generatedAt) : 0;
      const timeB = b.generatedAt ? Date.parse(b.generatedAt) : 0;
      return timeA - timeB;
    });
    result.push(...sorted);
  }

  // 计算每个已运行阶段相对于“前一个已运行阶段”的增量
  let lastRanItem = null;
  for (const item of result) {
    if (item.status === 'pending') {
      item.deltas = null;
      continue;
    }
    if (!lastRanItem) {
      item.deltas = null;
      lastRanItem = item;
      continue;
    }

    const deltas = {};

    // 1. 得分差
    if (item.score !== null && lastRanItem.score !== null) {
      deltas.score = item.score - lastRanItem.score;
    } else {
      deltas.score = null;
    }

    // 2. 规则通过率差
    if (item.rulePassRate !== null && lastRanItem.rulePassRate !== null) {
      deltas.rulePassRate = item.rulePassRate - lastRanItem.rulePassRate;
    } else {
      deltas.rulePassRate = null;
    }

    // 3. 证据统计差 (commits, pulls, issues, releases)
    const counts = {};
    let hasCountsDelta = false;
    const curCounts = item.counts || {};
    const prevCounts = lastRanItem.counts || {};
    for (const key of ['commits', 'pulls', 'issues', 'releases']) {
      const curVal = curCounts[key];
      const prevVal = prevCounts[key];
      if (curVal !== undefined && prevVal !== undefined && curVal !== null && prevVal !== null) {
        counts[key] = curVal - prevVal;
        hasCountsDelta = true;
      } else {
        counts[key] = null;
      }
    }
    deltas.counts = hasCountsDelta ? counts : null;

    // 4. 社群健康差 (stars, forks, contributors)
    const community = {};
    let hasCommunityDelta = false;
    const curComm = item.community || {};
    const prevComm = lastRanItem.community || {};
    for (const key of ['stars', 'forks', 'contributors']) {
      const curVal = curComm[key];
      const prevVal = prevComm[key];
      if (curVal !== undefined && prevVal !== undefined && curVal !== null && prevVal !== null) {
        community[key] = curVal - prevVal;
        hasCommunityDelta = true;
      } else {
        community[key] = null;
      }
    }
    deltas.community = hasCommunityDelta ? community : null;

    item.deltas = deltas;
    lastRanItem = item;
  }

  return result;
}

export const _internal = {
  ACCEPTABLE_DEPENDENCY_STATUSES,
  safeReportSlug,
  parseGeneratedAt,
  compareCandidates,
  loadPhaseTimelineData
};

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - 舊 JSON report 沒有 phase.id，不算 dependency result。
 *    - warn 保留歷史報告的相容判讀；require-met 僅允許已知版本、資料完整的實際驗證通過。
 *    - timeline 數據的順序如果提供了配置，則嚴格按照 config.milestones 順序輸出。
 * 2. 潛在邊界情況：
 *    - matching report 缺少 generatedAt 時用檔案 mtime 排序，並保留 warning。
 *    - 多個 report timestamp 相同時用 lexical file path 確保結果穩定。
 *    - 對未執行的配置 Phase 會填充 'pending' 狀態與 null 分數。
 * 3. 模組依賴：
 *    - 只讀 filesystem；目錄建立與輸出寫入會在後續 task 處理。
 */
