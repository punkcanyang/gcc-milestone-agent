/** __ai_context__：範例及正式報告以同一組規則顯示白話結論。 */
import { useState, useEffect, useRef } from "react";
import { verifyWebReport } from "../../../src/report-format.js";
import { buildFollowUp } from "../../../src/follow-up.js";
import { plainReview } from "../../../src/quick-start.js";
import type { Report } from "../lib/types";

const statusColors: Record<string, string> = {
  met: "bg-emerald-100 text-emerald-900",
  not_met: "bg-rose-100 text-rose-900",
  partially_met: "bg-amber-100 text-amber-900",
  inconclusive: "bg-slate-100 text-slate-900",
};

function FollowUp({ draft }: { draft: NonNullable<ReturnType<typeof buildFollowUp>> }) {
  const [text, edit] = useState(draft.text);
  const [notice, notify] = useState("");
  const revision = useRef(0);
  function change(value: string) {
    revision.current++;
    edit(value);
    notify("");
  }
  async function copy() {
    const current = ++revision.current;
    try {
      await navigator.clipboard.writeText(text);
      if (current === revision.current) notify("已複製，送出前請先核對。");
    } catch {
      if (current === revision.current) notify("無法存取剪貼簿，請手動選取並複製上方文字。");
    }
  }
  return <div className="space-y-3 border-t p-5 text-sm [overflow-wrap:anywhere]">
    {draft.reviewer.length > 0 && <aside><strong>評審先查證</strong>
      {draft.reviewer.map((line, i) => <p key={i}>{line}</p>)}</aside>}
    {draft.text ? <>
      <label className="block font-semibold" htmlFor="team-draft">團隊補件清單（草稿）</label>
      <p>可直接編輯。修改只保留在本頁，請自行核對後寄送。</p>
      <textarea id="team-draft" className="w-full rounded-md border bg-background p-3 leading-6" rows={9}
        value={text} onChange={e => change(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <button className="rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
          disabled={!text.trim()} onClick={copy}>複製補件清單</button>
        <button className="underline" onClick={() => change(draft.text)}>還原草稿</button>
        <span role="status">{notice}</span>
      </div>
    </> : <p>目前沒有可交給團隊的補件項目。</p>}
  </div>;
}

function VerifiedFollowUp({ report }: { report: Report }) {
  const [checked, setChecked] = useState<{ report: Report; ok: boolean }>();
  useEffect(() => {
    let cancelled = false;
    verifyWebReport(report, () => cancelled).catch(() => false).then(ok => {
      if (!cancelled) setChecked({ report, ok });
    });
    return () => { cancelled = true; };
  }, [report]);
  if (checked?.report !== report) return <p className="p-5">正在核對報告與證據…</p>;
  if (!checked.ok) return <p role="alert" className="p-5">無法驗證報告完整性，請核對原始 JSON 後再產生補件清單。</p>;
  const draft = buildFollowUp(report);
  return draft && <FollowUp draft={draft} />;
}

export default function PlainReview({ report, demo = false }: { report: Report; demo?: boolean }) {
  const review = plainReview(report);
  if (!review) return null;
  return <section className="rounded-xl border bg-card text-card-foreground shadow-sm">
    <header className="space-y-2 p-5">
      <h2 className="text-xl font-semibold">{review.title} · {review.result}</h2>
      <p className="text-sm font-medium leading-7">{review.counts}</p>
      <p className="text-sm text-muted-foreground">{review.note}</p>
    </header>
    {review.rows.map(row => {
      const rule = report.rules.find(r => r.id === row.id)!;
      const refs = rule.result.explainability || [];
      const title = demo ? (row.id === "D1" ? "將報告匯出成 PDF" : "搜尋報告全文") : row.title;
      return <div className="space-y-2 border-t p-5 [overflow-wrap:anywhere]" key={row.id}>
        <div className="flex flex-wrap items-center gap-3">
          <span className={"rounded px-2 py-1 text-xs font-semibold " + statusColors[row.verdict]}>{row.label}</span>
          <h3 className="font-medium">{report.config?.deliveryPlan && row.id + " · "}{title}</h3>
        </div>
        <p className="text-sm">{row.next}</p>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-muted-foreground">查看證據與判定依據</summary>
          <p className="my-2">{rule.result.semantic?.rationale}</p>
          {refs.map((item, i) => <div className="my-1 rounded-md bg-muted p-3" key={i}>
            <code>{item.snippet}</code>
            {!demo && /^https:\/\/github\.com\//.test(item.url) &&
              <a className="block underline" href={item.url} target="_blank" rel="noreferrer">{item.url}</a>}
          </div>)}
        </details>
      </div>;
    })}
    {report.config?.deliveryPlan && <VerifiedFollowUp report={report} />}
  </section>;
}
// [For Future AI] 範例的連結沒有實際位置，不提供連外動作。
