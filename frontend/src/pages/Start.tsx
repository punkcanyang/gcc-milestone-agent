/** __ai_context__：首次使用入口。範例只讀隨程式發佈的模擬報告，絕不寫入專案紀錄。 */
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, FileText, GitBranch, Play, Check } from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useStore } from "../lib/store";
import PlainReview from "../components/PlainReview";
import { quickOptions } from "../../../src/quick-start.js";
import sample from "../../../docs/examples/proposal-report.json";
import type { Report } from "../lib/types";

export function Demo() {
  const [show, setShow] = useState(false);
  return <div className="mx-auto max-w-3xl space-y-6">
    <div className="flex items-center justify-between text-sm">
      <Link className="underline" to="/">回到首頁</Link>
      <span className="rounded-full bg-muted px-3 py-1">離線範例 · 不會儲存紀錄</span>
    </div>
    <h1 className="text-3xl font-bold">{show ? "只有一項承諾符合條件" : "第一期承諾交付兩項功能"}</h1>
    {show ? <>
      <p>PR #7 的自動化流程成功，但只找到 PDF 匯出的交付證據。請展開兩項結果比較。</p>
      <PlainReview report={sample as unknown as Report} demo />
      <div className="flex flex-wrap justify-between gap-3">
        <Button variant="outline" onClick={() => setShow(false)}>回看提案</Button>
        <Button asChild><Link to="/proposal">使用自己的申請書 <ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
      </div>
    </> : <>
      <p>這是一份模擬申請書。先核對承諾，再看看團隊提交了哪些證據。</p>
      <div className="divide-y rounded-xl border bg-card px-6 shadow-sm">
        <div className="py-5"><b>qa/demo · 第一期</b><p className="mt-1 text-sm text-muted-foreground">截止日 2026 年 10 月 31 日　·　本期補助 100 USDC</p></div>
        {sample.rules.map(rule => <div key={rule.id} className="space-y-2 py-5">
          <h2 className="font-semibold">{rule.id === "D1" ? "01　將報告匯出成 PDF" : "02　搜尋報告全文"}</h2>
          <p className="text-sm text-muted-foreground">{rule.condition.quote}</p>
          <details className="text-sm"><summary className="cursor-pointer">查看已設定的驗收條件</summary>
            <p>{rule.condition.path} · {rule.condition.marker}</p>
            <p>{rule.condition.testPath} · {rule.condition.testMarker}</p>
            <p>自動化流程 {rule.condition.workflow}　{rule.condition.releaseTag}</p>
          </details>
        </div>)}
      </div>
      <Button size="lg" onClick={() => setShow(true)}>查看這兩項的證據 <ArrowRight className="ml-2 h-4 w-4" /></Button>
    </>}
  </div>;
}

export default function Start() {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const { runVerification, isRunning } = useStore();
  const navigate = useNavigate();
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  async function check() {
    setError("");
    try {
      if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:issues|discussions)\/\d+\/?(?:[?#].*)?$/i.test(url.trim())) {
        navigate("/proposal", { state: { url: url.trim() } });
        return;
      }
      const options = quickOptions(url);
      const result = await runVerification(options);
      if (!active.current) return;
      if (!result.success) throw new Error(result.error || "讀取 GitHub 失敗，請檢查倉庫名稱及權限。");
      const report = useStore.getState().reports.find(r => r.json_path === result.json_path);
      if (!report) throw new Error("找不到報告，請檢查報告目錄。");
      navigate("/report/" + encodeURIComponent(report.id));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  return <div className="mx-auto max-w-4xl space-y-7 py-3">
    <header className="space-y-2">
      <h1 className="text-3xl font-bold tracking-tight">團隊承諾的功能，交付了嗎？</h1>
      <p className="text-muted-foreground">從一份提案開始，逐項核對證據，找出還需要團隊補充的資料。</p>
    </header>
    <section className="rounded-2xl bg-[#123f37] p-7 text-white shadow-sm">
      <div className="flex items-center gap-2 text-sm text-emerald-100"><Play className="h-4 w-4" /> 第一次使用　／　約 1 分鐘</div>
      <h2 className="mb-2 mt-4 text-2xl font-semibold">用兩項承諾，試做一次驗收</h2>
      <p className="mb-5 text-emerald-50">團隊承諾 PDF 匯出與全文搜尋，測試流程也顯示成功。兩項都有交付嗎？</p>
      <Button asChild className="bg-[#cff597] text-emerald-950 hover:bg-lime-100"><Link to="/demo">試用範例 <ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
      <span className="mt-3 block text-sm text-emerald-100 sm:ml-4 sm:inline">離線操作，免設定金鑰</span>
    </section>
    <div className="grid gap-4 md:grid-cols-2">
      <section className="flex flex-col items-start gap-3 rounded-xl border bg-card p-5">
        <FileText className="h-6 w-6" />
        <h2 className="text-lg font-semibold">我有申請書</h2>
        <p className="grow text-sm leading-6 text-muted-foreground">貼上文字、Issue 或 Discussion 連結，或上傳文字型 PDF。核對承諾後，自動尋找程式碼、測試和版本。</p>
        <Button asChild><Link to="/proposal">匯入申請書 <ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
      </section>
      <form className="flex flex-col items-start gap-3 rounded-xl border bg-card p-5"
        onSubmit={e => { e.preventDefault(); if (url.trim() && !isRunning) void check(); }}>
        <GitBranch className="h-6 w-6" />
        <h2 className="text-lg font-semibold">我有 GitHub 網址</h2>
        <p className="text-sm leading-6 text-muted-foreground">倉庫首頁會檢查近 30 天的合併及自動化流程。Issue 或 Discussion 會帶入提案頁。</p>
        <Input aria-label="GitHub 網址" value={url} disabled={isRunning} onChange={e => { setUrl(e.target.value); setError(""); }} placeholder="https://github.com/owner/repo" />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button disabled={isRunning || !url.trim()} variant="outline"><Check className="mr-2 h-4 w-4" />{isRunning ? "讀取中…" : "開始檢查"}</Button>
      </form>
    </div>
    <p className="text-sm text-muted-foreground">已有驗收規則？ <Link to="/new" className="underline">進階驗收</Link>　·　<Link to="/dashboard" className="underline">管理多期專案</Link></p>
  </div>;
}
// [For Future AI] 倉庫活動只支援初步檢查，特定交付需由提案驗收。
