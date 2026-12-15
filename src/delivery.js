/**
 * __ai_context__：將已確認的承諾逐一比對同一次合併的程式、測試、CI 和版本。
 * 規則結果只由封存證據計算。AI 可指出值得看的新增行，無權改變判定。
 */
import { lineUrl } from './delivery-evidence.js';
import { modelJson } from './proposal.js';
import { recalculateRuleEval } from './rule-engine.js';
import { isIsoTimestamp } from './providers/types.js';

const quote = value => Array.from(value).slice(0, 240).join('');
const link = (url, snippet) => ({ url, snippet, source: 'github-api', matchedKeywords: [] });
const diffs = evidence => evidence.items.filter(i => i.type === 'delivery_diff' && i.source === 'github-api');
const applies = (c, change) => (!c.pr || String(change.metadata.number) === c.pr) &&
  (!c.expectedSha || c.expectedSha === change.metadata.sha);

// 採用自動建議時，僅接受同一 SHA、同名流程中最新建立且已完成的一批執行。
// 同一時間若有矛盾結果，交由評審確認。舊手動規則沿用原本的存在性判斷。
export function latestPushRuns(items, sha, inTime) {
  const groups = new Map();
  for (const item of items) {
    const m = item.metadata;
    if (item.source !== 'github-actions' || item.type !== 'ci_run' || m.headSha !== sha ||
        m.event !== 'push' || !m.completed || !inTime(m.createdAt) || !m.workflow) continue;
    const prior = groups.get(m.workflow);
    const created = Date.parse(m.createdAt);
    if (!prior || created > prior.created) groups.set(m.workflow, { created, items: [item] });
    else if (created === prior.created) prior.items.push(item);
  }
  return [...groups.values()].flatMap(group => group.items.every(i => i.metadata.status === 'success') ? group.items : []);
}

export function findLine(file, marker) {
  if (!file || !marker || marker.length < 3) return null;
  // 明確的識別字須完整匹配，避免 exportPdf 命中 exportPdfMock。
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'u');
  return file.lines.find(row => pattern.test(row.matchText ?? row.text));
}

function assess(plan, c, change, items, until) {
  const { sha, number, files, releases, eventAt } = change.metadata;
  const due = Math.min(c.due ? Date.parse(c.due + 'T23:59:59.999Z') : Infinity, until ? Date.parse(until) : Infinity);
  const inTime = time => isIsoTimestamp(time) && Date.parse(time) >= Date.parse(eventAt) && Date.parse(time) <= due;
  const refs = [change];
  const citations = [link(`https://github.com/${plan.repo}/pull/${number}`, change.title), link(change.url, sha)];
  const gaps = [];
  const file = files.find(f => f.path === c.path);
  const doc = file?.kind === 'docs';
  const implementation = (doc || file?.kind === 'code') && findLine(file, c.marker);
  const cite = (f, row) => citations.push(link(lineUrl(plan.repo, sha, f.path, row.line),
    `${f.path}:${row.line} · ${quote(row.text)}`));
  if (implementation) cite(file, implementation);
  else gaps.push(`缺少新增內容：${c.path} · ${c.marker}`);
  if (!inTime(eventAt)) gaps.push('合併時間超過本項期限');
  let unknown = false;
  if (!doc || c.testPath) {
    const test = files.find(f => f.path === c.testPath && f.kind === 'test');
    const added = findLine(test, c.testMarker);
    if (added) cite(test, added);
    else gaps.push(c.testPath ? `同一合併缺少測試：${c.testPath} · ${c.testMarker}` : '請指定測試檔與測試識別文字');
    if (!c.testPath) unknown = true;
  }
  if (!doc || c.workflow) {
    const runs = items.filter(i => i.source === 'github-actions' && i.type === 'ci_run' &&
      i.metadata.headSha === sha && i.metadata.event === 'push' && i.metadata.completed &&
      i.metadata.workflow === c.workflow && i.metadata.status === 'success' && inTime(i.metadata.createdAt));
    // GitHub 的 completed run 以最後更新時間作為保守上界，不能用建立時間代表完成。
    const eligible = c.expectedSha ? latestPushRuns(items, sha, inTime).filter(i => i.metadata.workflow === c.workflow) : runs;
    const ci = eligible.find(({ metadata: m }) => inTime(m.updatedAt) &&
      Date.parse(m.updatedAt) >= Date.parse(m.createdAt) &&
      (m.startedAt == null || inTime(m.startedAt) && (!c.expectedSha || Date.parse(m.createdAt) <= Date.parse(m.startedAt)) &&
        Date.parse(m.startedAt) <= Date.parse(m.updatedAt)));
    if (!ci && runs.length) {
      unknown = true;
      gaps.push(eligible.length ? '無法證實 CI 在期限內完成' : '最新的同名自動化流程未成功或結果不一致，請重新核對。');
    }
    if (ci && c.workflow) {
      refs.push(ci);
      citations.push({ ...link(ci.url, ci.title), source: 'github-actions' });
    } else gaps.push(c.workflow ? `缺少同一 SHA 的成功 push 工作流程：${c.workflow}` : '請指定 CI 工作流程名稱');
    if (!c.workflow) unknown = true;
  }
  if (c.releaseTag) {
    const release = items.find(i => i.source === 'github-api' && i.type === 'release' && i.metadata.published === true &&
      i.metadata.tag === c.releaseTag && inTime(i.metadata.publishedAt));
    const comparison = releases.find(r => r.tag === c.releaseTag);
    if (release && (!release.metadata.flagsKnown || comparison?.included &&
        Date.parse(comparison.committedAt) > Date.parse(release.metadata.publishedAt))) {
      unknown = true;
      gaps.push('無法證實正式版本的發布狀態或標籤時間');
    } else if (release && comparison?.included) {
      refs.push(release);
      citations.push(link(release.url, release.title), link(comparison.url, '版本包含此合併提交'));
    } else gaps.push(`缺少包含此 SHA 的期限內正式版本：${c.releaseTag}`);
  }
  const verdict = unknown ? 'inconclusive' : !implementation || !inTime(eventAt) ? 'not_met' : gaps.length ? 'partially_met' : 'met';
  return { verdict, gaps, refs, citations, implementation: Boolean(implementation), file: Boolean(file), sha, number };
}

function candidatesForAI(plan, evidence) {
  const candidates = [];
  for (const diff of diffs(evidence)) {
    const { sha, files, number } = diff.metadata;
    for (const file of files) {
      for (const row of file.lines) {
        const matching = plan.commitments.filter(c => applies(c, diff) &&
          (file.path === c.path || file.path === c.testPath));
        candidates.push({ sha, number, path: file.path, line: row.line, text: quote(row.text),
          priority: matching.some(c => [c.marker, c.testMarker].some(m => m && row.text.includes(m))) ? 2 : matching.length ? 1 : 0 });
      }
    }
  }
  return candidates.sort((a, b) => b.priority - a.priority).slice(0, 160);
}

export async function reviewChanges(plan, evidence, model) {
  const rows = candidatesForAI(plan, evidence);
  if (!rows.length) return [];
  const data = { commitments: plan.commitments.map(({ id, text }) => ({ id, text })),
    lines: rows.map(({ number, path, line, text }, index) => ({ index, number, path, line, text })) };
  const output = await modelJson('Compare each promise with these sampled additions. Explain likely functionality and gaps in the proposal language. Return {"notes":[{"id":"D1","index":0,"note":"..."}]}. Use only relevant line indices. Omit unsupported claims. No approval decisions.', data, model);
  if (!Array.isArray(output?.notes) || output.notes.length > 50) throw new Error('Invalid model notes');
  return output.notes.map(({ id, index, note }) => {
    const c = plan.commitments.find(item => item.id === id);
    const row = rows[index];
    if (!c || !Number.isInteger(index) || !row || (c.pr && c.pr !== String(row.number)) ||
        typeof note !== 'string' || !note.trim()) throw new Error('Invalid model citation');
    return { id, note: quote(note), url: lineUrl(plan.repo, row.sha, row.path, row.line) };
  });
}

export function evaluateDelivery(plan, evidence, notes = [], until) {
  const incomplete = evidence.errors.length > 0;
  const rules = plan.commitments.map(c => {
    const candidates = diffs(evidence).filter(d => applies(c, d));
    const ranked = c.path ? candidates.map(d => assess(plan, c, d, evidence.items, until)) : [];
    const rank = a => (a.verdict === 'met' ? 100 : a.verdict === 'partially_met' ? 50 : a.implementation ? 20 : a.file ? 10 : 0) - a.gaps.length;
    const best = ranked.filter(a => a.file || c.pr).sort((a, b) => rank(b) - rank(a))[0];
    const gaps = best?.gaps || [c.path ? (candidates.length ? '合併紀錄中找不到指定路徑：' + c.path : '未找到符合指定期間及 PR 的合併紀錄') : '待人工判讀。請確認檔案與新增內容條件'];
    if (incomplete) gaps.unshift('收集不完整，請檢查來源後重新驗證');
    const verdict = incomplete || !c.path ? 'inconclusive' : best?.verdict || 'not_met';
    const citations = best?.citations || [];
    // 沒有明確條件時，只列可供評審檢查的候選，絕不以關鍵字通過。
    if (!c.path) {
      const terms = c.text.toLowerCase().match(/[a-z0-9_]{3,}|[\u3400-\u9fff]{2,}/g) || [];
      for (const diff of candidates) {
        const { files, sha, number } = diff.metadata;
        const file = files.find(f => f.lines.some(row => terms.some(t => row.text.toLowerCase().includes(t))));
        if (!file) continue;
        const hit = file.lines.find(row => terms.some(t => row.text.toLowerCase().includes(t)));
        citations.push(link(lineUrl(plan.repo, sha, file.path, hit.line), `待查證 PR #${number} · ${file.path}:${hit.line} · ${quote(hit.text)}`));
        if (citations.length === 3) break;
      }
    }
    const recommendations = notes.filter(n => n.id === c.id);
    const rationale = gaps.length ? gaps.join('；') : '同一合併提交符合全部指定條件，功能品質仍需人工審查。';
    const refs = best?.refs || [];
    const citedUrls = citations.map(item => item.url);
    const considered = [...new Set([...candidates, ...refs].map(i => i.id))];
    return {
      id: c.id, text: c.text, required: true, keywords: [], source: 'github-api',
      condition: { type: 'proposal.delivery', ...c },
      result: {
        verification: 'structured', keywordMatched: false, hitCount: refs.length,
        evidenceIds: refs.map(i => i.id), consideredEvidenceIds: considered,
        sampleLinks: citedUrls.map(url => ({ url, matchedKeywords: [] })), explainability: citations,
        delivery: { gaps, notes: recommendations, sha: best?.sha, pr: best?.number },
        semantic: { verdict, method: 'structured', confidence: verdict === 'inconclusive' ? 0 : 100,
          rationale, citedUrls, keywordCoverage: 0, semanticCoverage: 0, sourceDiversity: new Set(refs.map(i => i.source)).size }
      }
    };
  });
  return recalculateRuleEval({ rules });
}
// [For Future AI] 不跨 PR 拼湊驗收；保留每個缺口及模型意見，重播不重新詢問模型。
