/**
 * __ai_context__：封存實際參與評估的資料與來源狀態。重播只讀本機 JSON，
 * 不讀取舊設定、附件路徑或憑證。SHA-256 用於核對一致性，不能證明作者身分。
 */
import crypto from 'node:crypto';

import { canonicalString, reportChecks, itemContent, ruleDefinitions, SCHEMA_VERSION, DECISION_VERSION, SCORING_VERSION } from './report-format.js';
export { ruleDefinitions, SCHEMA_VERSION, DECISION_VERSION, SCORING_VERSION };

export function digest(value) {
  return crypto.createHash('sha256').update(canonicalString(value)).digest('hex');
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
  for (const [value, expected] of reportChecks(report)) {
    if (digest(value) !== expected) {
      throw new Error('Report integrity check failed. Check the original JSON and its SHA-256 hashes.');
    }
  }
}
// [For Future AI] 新版判定或計分行為須更新版本。雜湊不包含任何外部檔案，附件使用報告內嵌內容。
