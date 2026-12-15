/** __ai_context__：CLI 與離線網頁共用相同的封存格式與待核對項目。 */
export const SCHEMA_VERSION = 3;
export const DECISION_VERSION = 'required-structured-v2';
export const SCORING_VERSION = 'activity60-rules40-bonus20-v1';

export function canonicalString(value) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]))
      : v);
}

export function ruleDefinitions(rules) {
  return rules.map(({ result, ...definition }) => definition);
}

export function itemContent(item) {
  const { attachments, ...metadata } = item.metadata || {};
  return {
    source: item.source, type: item.type, url: item.url || null,
    title: item.title || '', body: item.body || '',
    eventAt: metadata.eventAt || null, metadata
  };
}

export function* reportChecks(report) {
  if (report?.schemaVersion !== SCHEMA_VERSION || report.decisionVersion !== DECISION_VERSION ||
      report.scoringVersion !== SCORING_VERSION || report.evidenceBundle?.version !== 1) {
    throw new Error('Unsupported report version. Replay requires a schema v3 evidence bundle.');
  }
  const { reportHash, ...content } = report;
  const { config, rules, evidenceBundle: bundle } = report;
  if (!config || !Array.isArray(rules) || !Array.isArray(bundle.items) || !report.runId || !bundle.runId) {
    throw new Error('Report integrity check failed. Missing required fields.');
  }
  yield [content, reportHash];
  yield [config, report.configHash];
  yield [ruleDefinitions(rules), report.rulesHash];
  yield [bundle, report.evidenceHash];
  for (const item of bundle.items) yield [itemContent(item), item.sha256];
}
export async function verifyWebReport(report, cancelled = () => false) {
  const encoder = new TextEncoder();
  for (const [value, expected] of reportChecks(report)) {
    if (cancelled()) return false;
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(canonicalString(value)));
    const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (actual !== expected) return false;
  }
  return !cancelled();
}
// [For Future AI] 只檢查一致性，無法驗證作者身分或資料真實性。
