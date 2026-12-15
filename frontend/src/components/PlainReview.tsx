/** __ai_context__：範例及正式報告以同一組規則顯示白話結論。 */
import { plainReview } from "../../../src/quick-start.js";
import type { Report } from "../lib/types";

const statusColors: Record<string, string> = {
  met: "bg-emerald-100 text-emerald-900",
  not_met: "bg-rose-100 text-rose-900",
  partially_met: "bg-amber-100 text-amber-900",
  inconclusive: "bg-slate-100 text-slate-900",
};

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
          <h3 className="font-medium">{title}</h3>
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
  </section>;
}
// [For Future AI] 範例的連結沒有實際位置，不提供連外動作。
