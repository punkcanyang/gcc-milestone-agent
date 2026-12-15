/**
 * __ai_context__：從已合併的 GitHub 變更提出可核對的驗收條件。
 * 探索只讀取證據，不採用建議、不執行模型，也不寫入正式報告或快照。
 */
import { collectFromProviders } from './providers/index.js';
import { isIsoTimestamp } from './providers/types.js';
import { collectDeliveryEvidence, compareRelease, lineUrl } from './delivery-evidence.js';
import { reviewScope } from './proposal.js';
import { findLine, latestPushRuns } from './delivery.js';
import { _internal } from './milestone-check.js';

const glossary = [
  [/匯出|导出/g, 'export'], [/匯入|导入/g, 'import'], [/搜尋|搜索/g, 'search'], [/全文/g, 'full text'], [/登入|登录/g, 'login'],
  [/錢包|钱包/g, 'wallet'], [/連接|连接/g, 'connect'], [/付款|支付/g, 'payment'], [/上傳|上传/g, 'upload'],
  [/下載|下载/g, 'download'], [/通知/g, 'notification'], [/說明文件|说明文档|文档|說明|说明|手冊|手册/g, 'docs'], [/安裝|安装/g, 'install']
];
const noise = new Set('支援 支持 提供 完成 開發 开发 新增 實作 实作 實現 实现 功能 文件 報告 报告 自動 自动 支援將 使用者 將 檔案 档案 操作 使用 docs documentation guide readme manual can new allows users into should when user the for and add with from into support provide deliver implement function async return class test tests src const report reports feature file code public this new should'.split(' '));
function words(input) {
  let s = input.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  for (const [pattern, word] of glossary) s = s.replace(pattern, ' ' + word + ' ');
  return [...new Set((s.match(/[a-z\d]{3,}|[\u3400-\u9fff]{2,}/g) || [])
    .map(t => t.replace(/^(export|import|download|upload|connect|payment|notification|wallet)s$/, '$1').replace(/^searches$/, 'search'))
    .filter(t => !noise.has(t) && !/^\d+$/.test(t)))];
}

const generic = new Set(['export', 'import', 'default', 'return', 'render', 'async', 'test', 'const', 'assert', 'await', 'describe']);
function bestLine(files, kinds, terms) {
  if (!terms.length) return null;
  let best;
  for (const file of files) {
    if (!kinds.includes(file.kind) || file.unavailable) continue;
    for (const row of file.lines) {
      const text = row.matchText ?? row.text;
      if (text.length > 600) continue;
      const identifiers = text.match(/[\p{L}_][\p{L}_\d]{2,99}/gu) || [];
      const title = file.kind === 'test' && text.match(/['"`]([^'"`]{3,120})['"`]/)?.[1];
      for (const marker of [...(title ? [title.trim()] : []), ...identifiers]) {
        if (generic.has(marker)) continue;
        const hits = words(marker).filter(w => terms.includes(w));
        // 要求所有辨識出的主題詞，避免只因同名動詞或副檔名而推薦另一項功能。
        if (hits.length !== terms.length || !findLine({ lines: [row] }, marker)) continue;
        const score = hits.length * 10 + (title === marker ? 2 : 0);
        if (!best || score > best.score) best = { score, hits, path: file.path, marker, row };
      }
    }
  }
  return best;
}

function forMerge(c, item, items, repo, until) {
  const { number, sha, eventAt, files } = item.metadata;
  const deadline = Math.min(c.due ? Date.parse(c.due + 'T23:59:59.999Z') : Infinity, until ? Date.parse(until) : Infinity);
  if ((c.pr && c.pr !== String(number)) || Date.parse(eventAt) > deadline) return null;
  const terms = words(c.text);
  const docs = /\b(?:docs?|documentation|readme|manual|guide)\b|說明|说明|文档|手冊|手册|操作指南/i.test(c.text) &&
    !terms.some(t => ['upload','download','import','export','payment','login','connect','search'].includes(t));
  const impl = bestLine(files, docs ? ['docs'] : ['code'], terms);
  if (!impl) return null;
  const test = docs ? null : bestLine(files, ['test'], impl.hits);
  const timely = t => isIsoTimestamp(t) && Date.parse(t) >= Date.parse(eventAt) && Date.parse(t) <= deadline;
  const workflows = latestPushRuns(items, sha, timely).filter(i => {
    const m = i.metadata;
    return !docs && typeof m.workflow === 'string' && m.workflow.trim() && timely(m.updatedAt) && Date.parse(m.updatedAt) >= Date.parse(m.createdAt) &&
      (m.startedAt == null || timely(m.startedAt) && Date.parse(m.createdAt) <= Date.parse(m.startedAt) && Date.parse(m.startedAt) <= Date.parse(m.updatedAt));
  });
  const workflow = workflows.find(i => {
    const name = i.metadata.workflow;
    return /\b(?:ci|tests?|checks?|verify|verification)\b|測試|测试/i.test(name) &&
      !/\b(?:docs?|documentation|publish|deploy|release|pages)\b|文件|文档/i.test(name);
  });
  const criteria = { pr: String(number), expectedSha: sha, path: impl.path, marker: impl.marker,
    testPath: test?.path || '', testMarker: test?.marker || '', workflow: workflow?.metadata.workflow || '' };
  const gaps = [];
  if (!docs && !test) gaps.push('尚未找到同一次交付的相關測試');
  if (!docs && !workflow) gaps.push('尚未找到同一次交付且如期成功的自動化流程');
  const lines = [impl, test].filter(Boolean).map(({ path, row }) => ({
    path, line: row.line, snippet: Array.from(row.text).slice(0, 200).join(''),
    url: lineUrl(repo, sha, path, row.line)
  }));
  return { criteria, lines, matched: impl.hits, gaps, score: impl.score + (test ? 3 : 0) + (workflow ? 2 : 0),
    released: [], mergedAt: eventAt, deadline };
}

export async function discoverPlan(input, { planPhase, since, until } = {}) {
  const plan = reviewScope(input, planPhase);
  const sinceIso = _internal.normalizeDate(since);
  const untilIso = _internal.normalizeDate(until, 'until');
  if (sinceIso && untilIso && sinceIso > untilIso) throw new Error('開始日不得晚於截止時間');
  const [owner, name] = plan.repo.split('/');
  const raw = await collectFromProviders(['github-api', 'github-actions'], {
    owner, name, sinceIso, untilIso, token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  });
  await collectDeliveryEvidence(raw, plan, { since: sinceIso, until: untilIso });
  const warnings = raw.errors.map(e => e.provider + ' · ' + e.message);
  const changes = raw.items.filter(i => i.type === 'delivery_diff');
  const releases = raw.items.filter(i => i.type === 'release' && i.metadata.published && i.metadata.flagsKnown &&
    /^[\w][\w.-]{0,127}$/.test(i.metadata.tag));
  const cache = new Map();
  const suggestions = [];
  for (const c of plan.commitments) {
    // 不覆寫評審或外部草稿已經填好的條件。
    if (c.path || c.testPath || c.workflow || c.expectedSha) continue;
    const best = changes.map(i => forMerge(c, i, raw.items, plan.repo, untilIso)).filter(Boolean)
      .sort((a, b) => b.score - a.score)[0];
    if (!best) continue;
    const { deadline, score, ...candidate } = best;
    const sha = candidate.criteria.expectedSha;
    for (const { metadata: m } of releases.filter(({ metadata: m }) =>
      (!c.releaseTag || c.releaseTag === m.tag) && Date.parse(m.publishedAt) >= Date.parse(best.mergedAt) &&
      Date.parse(m.publishedAt) <= deadline).slice(0, 3)) {
      const key = sha + '/' + m.tag;
      if (!cache.has(key)) {
        if (cache.size >= 12) { warnings.push('版本比對已達上限，請縮小查詢範圍。'); break; }
        try { cache.set(key, await compareRelease(plan.repo, sha, m.tag)); }
        catch { cache.set(key, null); warnings.push('無法比對版本 ' + m.tag); }
      }
      const evidence = cache.get(key);
      if (evidence?.included && Date.parse(evidence.committedAt) <= Date.parse(m.publishedAt)) candidate.released.push(m.tag);
    }
    if (c.releaseTag && !candidate.released.includes(c.releaseTag)) candidate.gaps.push('尚未確認指定的正式版本');
    suggestions.push({ id: c.id, ...candidate });
  }
  return { repo: plan.repo, merges: changes.length, warnings: [...new Set(warnings)], suggestions };
}
// [For Future AI] 不以建議判定通過。正式驗收會再次向 GitHub 取證並比對評審採用的 SHA。
