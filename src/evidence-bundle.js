/**
 * __ai_context__：封存實際參與評估的資料與來源狀態。重播只讀本機 JSON，
 * 不讀取舊設定、附件路徑或憑證。SHA-256 用於核對一致性，不能證明作者身分。
 */
import crypto from 'node:crypto';

export const SCHEMA_VERSION = 3;
export const DECISION_VERSION = 'required-structured-v2';
export const SCORING_VERSION = 'activity60-rules40-bonus20-v1';

export function digest(value) {
  const canonical = JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]))
      : v);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function ruleDefinitions(rules) {
  return rules.map(({ result, ...definition }) => definition);
}

function itemContent(item) {
  const { attachments, ...metadata } = item.metadata || {};
  return {
    source: item.source, type: item.type, url: item.url || null,
    title: item.title || '', body: item.body || '',
    eventAt: metadata.eventAt || null, metadata
  };
}

export function makeBundle(evidence, { runId, startedAt, attachments }) {
  const completedAt = new Date().toISOString();
  const seen = new Map();
  const items = evidence.items.map(item => {
    const content = itemContent(item);
    const sha256 = digest(content);
    // 同一份來源資料在不同次執行使用相同 ID，完全相同的重複列仍可逐筆查核。
    const occurrence = (seen.get(sha256) || 0) + 1;
    seen.set(sha256, occurrence);
    const id = occurrence === 1 ? sha256 : sha256 + '-' + occurrence;
    return { id, sha256, observedAt: evidence.timings[item.source].completedAt, ...content };
  });
  const providerMeta = Object.fromEntries(Object.entries(evidence.providerMeta).map(([source, meta]) => {
    const { attachments: paths, ...facts } = meta;
    const attachmentIds = attachments.filter(a => a.source === source).map(a => a.id);
    return [source, { ...facts, attachmentIds }];
  }));
  return { version: 1, runId, startedAt, completedAt, ...evidence, items, providerMeta };
}

export function sealReport(payload, bundle, config) {
  Object.assign(payload, {
    schemaVersion: SCHEMA_VERSION, decisionVersion: DECISION_VERSION, scoringVersion: SCORING_VERSION,
    config, configHash: digest(config), rulesHash: digest(ruleDefinitions(payload.rules)),
    evidenceBundle: bundle, evidenceHash: digest(bundle)
  });
  payload.reportHash = digest(payload);
}

export function verifyReport(report) {
  if (report?.schemaVersion !== SCHEMA_VERSION || report.decisionVersion !== DECISION_VERSION ||
      report.scoringVersion !== SCORING_VERSION || report.evidenceBundle?.version !== 1) {
    throw new Error('Unsupported report version. Replay requires a schema v3 evidence bundle.');
  }
  const { reportHash, ...content } = report;
  const { config, rules, evidenceBundle: bundle } = report;
  if (digest(content) !== reportHash || !config || !Array.isArray(rules) || !Array.isArray(bundle.items) ||
      !report.runId || !bundle.runId || digest(config) !== report.configHash ||
      digest(ruleDefinitions(rules)) !== report.rulesHash || digest(bundle) !== report.evidenceHash ||
      bundle.items.some(item => digest(itemContent(item)) !== item.sha256)) {
    throw new Error('Report integrity check failed. Check the original JSON and its SHA-256 hashes.');
  }
}
// [For Future AI] 新版判定或計分行為須更新版本。雜湊不包含任何外部檔案，附件使用報告內嵌內容。
