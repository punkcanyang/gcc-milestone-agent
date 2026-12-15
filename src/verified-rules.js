/**
 * __ai_context__
 * 模組角色：以來源事實驗證少量明確的驗收條件，與文字相似度分開。
 * 系統位置：rule-engine → 本模組；未知欄位或時間一律待確認。
 */
const SPECS = {
  'release.exists': { source: 'github-api', type: 'release', field: 'published', expected: true, time: 'publishedAt' },
  'pull.merged': { source: 'github-api', type: 'pull', field: 'merged', expected: true, time: 'mergedAt' },
  'ci.success': { source: 'github-actions', type: 'ci_run', field: 'status', expected: 'success', time: 'createdAt' },
  'url.reachable': { source: 'url-checker', type: 'url_check', field: 'reachable', expected: true },
};
const METRICS = {
  'discord-api': ['memberCount', 'onlineCount'],
  'telegram-group': ['memberCount'],
  'github-community': ['stars', 'forks', 'contributorCount'],
};

export function normalizeCondition(condition, source) {
  if (condition == null) return null;
  if (!condition || typeof condition !== 'object' || Array.isArray(condition)) throw new Error('Invalid rule condition');
  const allowed = condition.type === 'metric.gte' ? ['type', 'field', 'value'] : ['type'];
  if (Object.keys(condition).some(key => !allowed.includes(key))) throw new Error('Unsupported condition field');
  if (condition.type === 'metric.gte') {
    if (!METRICS[source]?.includes(condition.field) || typeof condition.value !== 'number' || !Number.isFinite(condition.value) || condition.value < 0) {
      throw new Error('metric.gte requires a supported source/field and a non-negative numeric value');
    }
    return { type: condition.type, field: condition.field, value: condition.value };
  }
  const spec = SPECS[condition.type];
  if (!spec || (source && source !== spec.source)) throw new Error(`Invalid condition/source: ${condition.type}`);
  return { type: condition.type };
}

export function conditionSource(rule) {
  return rule.source || SPECS[rule.condition?.type]?.source || null;
}

export function verifyCondition(rule, evidence, { sinceIso, untilIso } = {}) {
  const condition = rule.condition;
  const spec = SPECS[condition.type];
  const source = conditionSource(rule);
  let candidates = evidence.filter(e => e.source === source && (!spec || e.type === spec.type));
  if (!spec) {
    const measured = candidates.filter(item => Object.hasOwn(item.metadata || {}, condition.field));
    if (measured.length) candidates = measured;
  }
  let unknown = false;
  const passed = [];
  for (const item of candidates) {
    const meta = item.metadata || {};
    if (meta.error) { unknown = true; continue; }
    const value = meta[spec?.field || condition.field];
    if (value === undefined || value === null || (condition.type === 'metric.gte' && (typeof value !== 'number' || !Number.isFinite(value)))) {
      unknown = true;
      continue;
    }
    // 明確未合併、未發布或執行失敗時，沒有成功事件的時間是正常的。
    if (spec && typeof value !== typeof spec.expected) { unknown = true; continue; }
    if (spec ? value !== spec.expected : value < condition.value) continue;
    // 判斷事件日期，不能用舊 PR 最近被留言的時間當成合併日期。
    if ((sinceIso || untilIso) && spec?.time) {
      const eventTime = Date.parse(meta[spec.time]);
      if (!Number.isFinite(eventTime)) { unknown = true; continue; }
      if ((sinceIso && eventTime < Date.parse(sinceIso)) ||
          (untilIso && eventTime > Date.parse(untilIso))) continue;
    }
    passed.push(item);
  }
  return {
    verdict: passed.length ? 'met' : unknown ? 'inconclusive' : 'not_met',
    evidence: passed,
    considered: candidates,
    rationale: passed.length ? 'Verified structured evidence satisfies the condition.' : unknown ? 'Required evidence fields or event time are unavailable.' : 'Collected evidence does not satisfy the condition.'
  };
}

// [For Future AI] 不從標題推導布林值或數值；新增條件須同時定義來源與反例測試。
