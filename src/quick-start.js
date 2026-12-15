/** __ai_context__：桌面與 CLI 共用的快速檢查與白話摘要。此模組不得存取網路或磁碟。 */
export function quickOptions(input, now = new Date()) {
  const match = /^(?:https:\/\/github\.com\/)?([a-z\d][a-z\d-]{0,38}\/[\w.-]{1,104})\/?$/i.exec(input.trim());
  const repo = match?.[1].replace(/\.git$/i, '');
  if (!repo || !/\/[\w.-]{1,100}$/.test(repo) || /\/\.{1,2}$/.test(repo)) {
    throw new Error('請貼上 GitHub 倉庫首頁網址或 owner/repo。');
  }
  return { repo, milestone: '近 30 天的倉庫活動', profile: 'gcc-allocation',
    since: new Date(now.getTime() - 30 * 86400000).toISOString(), until: now.toISOString() };
}

const labels = { met: '符合條件', partially_met: '部分符合', not_met: '未符合條件', inconclusive: '待確認' };
function advice(rule, verdict, activity) {
  if (activity) {
    if (verdict === 'inconclusive') return '請檢查資料來源與讀取權限。';
    if (rule.id === 'GCC-A3') return verdict === 'met' ? '期間內有合併紀錄。' : '期間內未找到合併紀錄。';
    return verdict === 'met' ? '在期間內建立的自動化流程中，有成功紀錄。' : '在期間內建立的自動化流程中，未找到成功紀錄。';
  }
  if (verdict === 'met') return '請開啟證據，人工核對實際功能或文件。';
  if (!rule.condition?.path) return '尚未指定驗收條件，請核對交付檔案與新增內容。';
  const gaps = rule.result.delivery?.gaps || [];
  return gaps.map(gap => {
    if (gap.startsWith('缺少同一 SHA')) return '請核對同一次交付的自動化流程是否成功。';
    if (gap.startsWith('缺少包含此 SHA')) return '請核對期限內的正式版本是否包含這次交付。';
    if (gap.startsWith('同一合併缺少測試')) return '這次交付缺少指定測試，請核對測試檔案。';
    if (gap.startsWith('無法證實 CI')) return '無法確認自動化流程是否如期完成。';
    if (gap.startsWith('合併紀錄中找不到')) return '未找到指定檔案，請向團隊確認交付位置。';
    return gap;
  }).join(' ') || '請查看下方證據與驗收條件。';
}

export function plainReview(report) {
  const activity = !report.config?.deliveryPlan && report.profile === 'gcc-allocation';
  if (!activity && !report.config?.deliveryPlan) return null;
  const required = (report.rules || []).filter(r => r.required !== false);
  // 舊版範本重用過相同編號，須同時核對實際規則類型，避免錯譯。
  if (activity && (required.length !== 2 ||
      !required.some(r => r.id === 'GCC-A3' && r.condition?.type === 'pull.merged') ||
      !required.some(r => r.id === 'GCC-A6' && r.condition?.type === 'ci.success'))) return null;
  const incomplete = report.collection?.status !== 'complete';
  const rows = required.map(rule => {
    const result = rule.result?.semantic?.verdict;
    const verdict = Object.hasOwn(labels, result) ? result : 'inconclusive';
    return { id: rule.id, title: activity ? (rule.id === 'GCC-A3' ? '合併程式變更' : '自動化流程成功') : rule.text,
      verdict, label: labels[verdict],
      next: incomplete && verdict === 'inconclusive' ? '資料收集不完整，請檢查讀取權限、查詢期間或來源錯誤後重試。' : advice(rule, verdict, activity) };
  });
  const counts = Object.keys(labels).map(k => [labels[k], rows.filter(row => row.verdict === k).length]);
  return { title: activity ? '倉庫活動摘要' : '提案驗收摘要',
    result: incomplete ? labels.inconclusive : labels[report.status] || labels.inconclusive,
    counts: counts.map(([label, n]) => label + ' ' + n + ' 項').join('　'),
    note: activity ? '兩項活動可能來自不同提交，無法證明特定功能已交付。請用申請書逐項驗收。'
      : '只核對指定證據。功能品質和撥款仍需人工審查。', rows };
}
// [For Future AI] 只翻譯既有結論。不得把活動分數、選填規則或推薦內容當成已交付。
