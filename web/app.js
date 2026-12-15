/** __ai_context__：離線頁面只讀使用者選取的檔案。所有匯入欄位皆以純文字顯示。 */
const get = id => document.getElementById(id);
let revision = 0;
let original = '';

function append(parent, tag, text, className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  parent.append(element);
  return element;
}

function clearView() {
  revision++;
  get('report').hidden = get('clear').hidden = true;
  get('draft').value = original = '';
  for (const id of ['summary', 'reviewer', 'notice', 'status', 'hint']) get(id).replaceChildren();
  get('status').className = '';
}

function edited() {
  get('notice').textContent = '';
  get('copy').disabled = get('download').disabled = !get('draft').value.trim();
}

function show(report, demo) {
  const review = plainReview(report);
  if (!review || !review.rows.length) throw new Error('Unsupported profile');
  const summary = get('summary');
  append(summary, 'small', (demo ? '模擬資料' : '本機報告') + '　·　' + report.repo);
  append(summary, 'h2', review.title + ' · ' + review.result);
  append(summary, 'p', review.counts);
  append(summary, 'small', review.note);
  const byId = new Map(report.rules.map(rule => [rule.id, rule]));
  for (const row of review.rows) {
    const rule = byId.get(row.id);
    const section = append(summary, 'section', '');
    const heading = append(section, 'div', '', 'row');
    append(heading, 'span', row.label, 'badge ' + row.verdict);
    const title = demo ? (row.id === 'D1' ? '將報告匯出成 PDF' : '搜尋報告全文') : row.title;
    append(heading, 'strong', report.config?.deliveryPlan ? row.id + ' · ' + title : title);
    append(section, 'p', row.next);
    const detail = append(section, 'details', '');
    append(detail, 'summary', '查看證據與判定依據');
    append(detail, 'p', rule.result.semantic?.rationale);
    for (const ref of rule.result.explainability || []) append(detail, 'pre', [ref.snippet, ref.url].filter(Boolean).join('\n'));
  }
  const draft = buildFollowUp(report);
  get('follow').hidden = !draft;
  if (draft) {
    if (draft.reviewer.length) append(get('reviewer'), 'h3', '評審先查證');
    for (const item of draft.reviewer) append(get('reviewer'), 'p', item);
    get('hint').textContent = draft.text ? '可直接修改草稿。核對後再自行寄送。' : '目前沒有可交給團隊的補件項目。';
    get('editor').hidden = !draft.text;
    get('draft').value = original = draft.text;
    edited();
  }
  get('status').textContent = demo ? '範例使用模擬資料，連結僅供說明。' : '報告與證據的 SHA-256 相符。仍須查證作者與資料來源。';
  get('clear').hidden = get('report').hidden = false;
}

get('demo').onclick = () => { clearView(); show(sample, true); };
get('clear').onclick = clearView;
get('open').onclick = () => get('file').click();
get('file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  clearView();
  const current = revision;
  get('status').className = 'error';
  if (file.size > 8 * 1024 * 1024) {
    get('status').textContent = '檔案超過 8 MiB，請使用 CLI 重播。';
    return;
  }
  if (!globalThis.crypto?.subtle) {
    get('status').textContent = '目前環境無法驗證雜湊，請在支援 Web Crypto 的瀏覽器直接開啟本機 HTML。';
    return;
  }
  get('status').className = '';
  get('status').textContent = '正在核對報告與證據…';
  get('clear').hidden = false;
  try {
    const report = JSON.parse(await file.text());
    if (!await verifyWebReport(report, () => current !== revision)) throw new Error('Hash mismatch');
    if (current === revision) show(report, false);
  } catch {
    if (current !== revision) return;
    clearView();
    get('status').className = 'error';
    get('status').textContent = '無法開啟。請選擇未經修改的 v3 提案驗收或 GCC 活動快查 JSON 報告。';
  }
};
get('draft').oninput = edited;
get('reset').onclick = () => { get('draft').value = original; edited(); };
get('copy').onclick = async () => {
  const current = revision;
  const text = get('draft').value;
  let message;
  try {
    await navigator.clipboard.writeText(text);
    message = '已複製，送出前請先核對。';
  } catch {
    message = '無法存取剪貼簿，請手動選取文字或下載文字檔。';
  }
  if (current === revision && text === get('draft').value) get('notice').textContent = message;
};
get('download').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([get('draft').value], { type: 'text/plain;charset=utf-8' }));
  link.download = 'follow-up.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
// [For Future AI] 不建立遠端連結或持久化報告，切換檔案時要作廢前一次讀取。
