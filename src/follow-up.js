/** __ai_context__：將提案缺件轉成可複製的文字。網頁與桌面共用，不存取外部服務。 */
const requestsByGap = [
  ['缺少新增內容：', '請提供實作這項功能的合併 PR 連結和新增內容所在的檔案與行號。'],
  ['合併紀錄中找不到指定路徑：', '請提供對應的合併 PR 連結和檔案位置，若已改名也請說明。'],
  ['未找到符合指定期間及 PR 的合併紀錄', '請提供驗收期間內的合併 PR 連結與合併日期。'],
  ['同一合併缺少測試：', '請提供同一次合併中的測試檔連結與測試案例名稱。'],
  ['缺少同一 SHA 的成功 push 工作流程：', '請提供同一合併提交推送後成功的 CI 執行連結及提交 SHA。'],
  ['缺少包含此 SHA 的期限內正式版本：', '請提供期限內包含這次合併的正式版本連結、標籤和發布日期。'],
  ['合併時間超過本項期限', '請提供期限內的交付紀錄，或說明實際交付日期及延期安排。']
];

const clean = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();

export function buildFollowUp(report) {
  if (!report.config?.deliveryPlan) return null;
  const requests = [], reviewer = [];
  const incomplete = report.collection?.status !== 'complete' || report.providerErrors?.length ||
    report.collection.missingSources?.length || report.evidenceBundle?.errors?.length ||
    [report.collection.providers, report.evidenceBundle?.statuses].some(statuses =>
      Object.values(statuses || {}).some(value => !['complete', 'empty'].includes(value)));
  if (incomplete) reviewer.push('請先確認資料來源、權限及查詢期間，重新收集完整資料後再判斷。');
  for (const rule of report.rules) {
    if (rule.required === false || rule.condition?.type !== 'proposal.delivery') continue;
    const verdict = rule.result?.semantic?.verdict;
    if (verdict === 'met' || incomplete) continue;
    const { phase, due, path, marker } = rule.condition;
    const id = clean(rule.id);
    const amount = clean(rule.condition.amount);
    const rawTitle = clean(rule.text);
    const title = amount && /\d/.test(amount) && /[^\d.,\s]/.test(amount)
      ? rawTitle.replaceAll(amount, '（金額略）') : rawTitle;
    const items = (rule.result?.delivery?.gaps || []).map(gap =>
      requestsByGap.find(([reason]) => reason.endsWith('：') ? gap.startsWith(reason) : gap === reason)?.[1]);
    if (!path || !marker || !['partially_met', 'not_met'].includes(verdict) || !items.length || items.includes(undefined)) {
      reviewer.push(`${id} · ${title}　請核對驗收條件及證據，確認後再決定是否補件。`);
      continue;
    }
    requests.push({ id, title, phase: clean(phase), due: clean(due), items: [...new Set(items)] });
  }
  const text = requests.length ? [
    `團隊您好，關於 ${clean(report.repo)}，目前的資料還不足以確認以下項目，請協助補充相關證據。`,
    ...requests.map(({ id, title, phase, due, items }, index) =>
      `${index + 1}. ${[phase, id, title, due && '原訂期限 ' + due].filter(Boolean).join(' · ')}\n` +
      items.map(item => '   • ' + item).join('\n')),
    '若資料已提供，請指出對應連結或位置，謝謝！'
  ].join('\n\n') : '';
  return { requests, reviewer, text };
}
// [For Future AI] 只允許明確辨識的缺件。新增判定原因時同步更新上方對照與測試，勿轉傳原始片段、模型意見或來源錯誤。
