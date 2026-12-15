/** __ai_context__：提案原文與可編輯清單同頁核對，確認前不查實作倉庫。 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Plus, Trash2, FileDown, ClipboardCheck } from "lucide-react";
import { useStore } from "../lib/store";
import type { Commitment, ProposalPlan, VerificationRequest } from "../lib/types";
import { Card, CardContent } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";

const empty: Commitment = { id: "", phase: "", text: "", quote: "", amount: "", due: "", pr: "",
  path: "", marker: "", testPath: "", testMarker: "", workflow: "", releaseTag: "" };
const fields: [keyof Commitment, string, string][] = [
  ["phase", "期別", "M1"], ["amount", "本期金額", "1,000 USDC"],
  ["due", "交付期限（UTC）", "YYYY-MM-DD"], ["pr", "指定 PR 編號（選填）", "128"],
  ["path", "交付檔案", "src/export.ts"], ["marker", "預期新增的程式或文件片段", "exportPdf"],
  ["testPath", "測試檔案", "test/export.test.ts"], ["testMarker", "預期新增的測試片段", "exports a PDF"],
  ["workflow", "CI 工作流程名稱", "CI"], ["releaseTag", "指定正式版本（選填）", "v1.0.0"]
];

async function importFile(file: File): Promise<VerificationRequest["proposal"]> {
  if (file.size > 8 * 1024 * 1024) throw new Error("檔案上限 8 MiB");
  if (!/\.pdf$/i.test(file.name)) return { name: file.name, text: await file.text() };
  const pdf = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("讀取 PDF 失敗"));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
  return { name: file.name, pdf };
}

function saveDraft(plan: ProposalPlan) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" }));
  a.download = "proposal-plan.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Proposal() {
  const { runVerification, isRunning } = useStore();
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [file, setFile] = useState<File>();
  const [draft, setDraft] = useState<ProposalPlan>();
  const [phase, setPhase] = useState("");
  const [since, setSince] = useState("");
  const [ai, setAi] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const phases = [...new Set(draft?.commitments.map(c => c.phase.trim()).filter(Boolean))];
  const selected = draft?.commitments.filter(c => !phase || c.phase.trim() === phase) || [];
  function edit(changes: Partial<ProposalPlan>) {
    if (draft) setDraft({ ...draft, ...changes });
    setConfirmed(false);
    setError("");
  }
  function change(index: number, key: keyof Commitment, value: string) {
    if (key === "phase") setPhase("");
    edit({ commitments: draft?.commitments.map((c, i) => i === index ? { ...c, [key]: value } : c) });
  }
  async function load() {
    setError("");
    try {
      if (file && /\.json$/i.test(file.name)) {
        if (file.size > 1024 * 1024) throw new Error("驗收草稿上限 1 MiB");
        const plan = JSON.parse(await file.text());
        if (plan?.version !== 1 || [plan.project, plan.repo, plan.extraction, plan.source?.ref, plan.source?.text,
            plan.source?.kind, plan.source?.sha256].some(v => typeof v !== "string") ||
            !Array.isArray(plan.commitments) || plan.commitments.length > 50 ||
            plan.commitments.some((c: Commitment) => !c || typeof c !== "object" || typeof c.id !== "string" ||
              typeof c.phase !== "string" || Object.values(c).some(v => typeof v !== "string"))) {
          throw new Error("無法讀取這份驗收草稿");
        }
        setAi(false);
        setConfirmed(false);
        setDraft(plan);
        return;
      }
      const text = input.trim();
      const proposal = file ? await importFile(file) : /^https?:\/\/\S+$/.test(text) ? { url: text } : { text };
      const result = await runVerification({ repo: "", milestone: "", proposal, semantic_mode: ai ? "llm" : "heuristic" });
      if (!result.success || !result.draft) throw new Error(result.error || "無法匯入提案");
      setDraft(result.draft);
      setAi(false);
    } catch (e) { setError(String(e)); }
  }
  async function verify() {
    if (!draft || !confirmed) return;
    setError("");
    const result = await runVerification({ repo: "", milestone: "", plan: draft, confirm_plan: true,
      since: since || undefined, plan_phase: phase || undefined, semantic_mode: ai ? "llm" : "heuristic" });
    const report = useStore.getState().reports.find(r => r.json_path === result.json_path);
    if (!result.success || !report) setError(result.error || "無法開啟報告");
    else navigate("/report/" + encodeURIComponent(report.id));
  }
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex items-center justify-between gap-3">
      <div>
        <p className="mb-2 text-xs font-medium tracking-widest text-muted-foreground">{draft ? "02　核對承諾" : "01　匯入提案"}　／　03　查看證據</p>
        <h1 className="text-3xl font-bold">提案驗收</h1>
      </div>
      {draft && <Button variant="outline" disabled={isRunning} onClick={() => saveDraft(draft)}><FileDown className="mr-2 h-4 w-4" />匯出草稿</Button>}
    </header>
    <fieldset className="space-y-5" disabled={isRunning}>
      {!draft ? <Card><CardContent className="space-y-5 p-6">
        <label className="block space-y-2"><span className="font-medium">GitHub Issue、Discussion 連結或申請書原文</span>
          <Textarea rows={9} disabled={!!file} placeholder={"# 專案名稱\nRepo: owner/name\n## M1 · 2026-10-31 · 1000 USDC\n- 支援 PDF 匯出\n- 提供安裝說明"}
            value={input} onChange={e => setInput(e.target.value)} />
        </label>
        <label className="block space-y-2"><span>或選取 Markdown、文字、文字型 PDF、已匯出的 JSON 草稿</span>
          <Input type="file" accept=".txt,.md,.markdown,.pdf,.json" onChange={e => { setFile(e.target.files?.[0]); setAi(false); }} />
        </label>
        <p className="text-sm text-muted-foreground">本機解析會辨識期別標題與條列。匯入後可逐項增刪、修訂。Discussion 需要 GitHub 憑證。</p>
      </CardContent></Card> : <>
        <Card><CardContent className="space-y-4 p-5">
          <div className="flex justify-between gap-3"><strong>{draft.source.ref}</strong>
            <Button variant="outline" onClick={() => { setDraft(undefined); setFile(undefined); setSince(""); setPhase(""); setAi(false); setConfirmed(false); setError(""); }}>重新匯入</Button>
          </div>
          <details open><summary className="cursor-pointer text-sm">核對提案原文</summary>
            <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-4 text-sm">{draft.source.text}</pre>
          </details>
          <div className="grid gap-4 lg:grid-cols-2">
            <label>專案名稱<Input value={draft.project} onChange={e => edit({ project: e.target.value })} /></label>
            <label>實作倉庫<Input placeholder="owner/name" value={draft.repo} onChange={e => edit({ repo: e.target.value })} /></label>
          </div>
        </CardContent></Card>
        <p className="text-sm leading-6 text-muted-foreground">每項請保留可在原文找到的引文。程式交付需指定實作與測試的路徑、新增片段，以及同一合併提交的 CI。文件只需路徑與片段。尚無明確檢查條件的項目會列為待確認。</p>
        {!draft.commitments.length && <p role="status">未辨識出交付承諾，請依原文新增。</p>}
        {draft.commitments.map((c, i) => <Card key={c.id}><CardContent className="space-y-4 p-5">
          <div className="flex items-center justify-between"><strong>{c.id}　交付承諾</strong>
            <Button variant="ghost" aria-label={"移除 " + c.id} onClick={() => {setPhase(""); edit({ commitments: draft.commitments.filter((_, j) => i !== j) });}}><Trash2 className="h-4 w-4" /></Button>
          </div>
          <label className="block text-sm">原文引句<Textarea rows={2} value={c.quote} onChange={e => change(i, "quote", e.target.value)} /></label>
          <label className="block text-sm">驗收項目<Input value={c.text} onChange={e => change(i, "text", e.target.value)} /></label>
          <div className="grid gap-3 lg:grid-cols-2">
            {fields.map(([key, label, example]) => <label className="space-y-1 text-sm" key={key}><span>{label}</span>
              <Input placeholder={example} value={c[key] || ""} onChange={e => change(i, key, e.target.value)} />
            </label>)}
          </div>
        </CardContent></Card>)}
        <Button variant="outline" disabled={draft.commitments.length >= 50} onClick={() => {
          let i = 1;
          while (draft.commitments.some(c => c.id === "D" + i)) i++;
          edit({ commitments: [...draft.commitments, { ...empty, id: "D" + i }] });
        }}><Plus className="mr-2 h-4 w-4" />新增承諾</Button>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>驗收範圍<select className="mt-1 block h-10 w-full rounded-md border bg-background px-3" value={phase}
            onChange={e => { setPhase(e.target.value); setConfirmed(false); }}>
            <option value="">全部期別</option>{phases.map(p => <option key={p}>{p}</option>)}
          </select></label>
          <label>開始日期（UTC，選填）<Input type="date" value={since} onChange={e => { setSince(e.target.value); setConfirmed(false); }} /></label>
        </div>
      </>}
      {!(!draft && file && /\.json$/i.test(file.name)) && <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={ai} onChange={e => { setAi(e.target.checked); setConfirmed(false); }} />
        {draft ? "將承諾與抽樣新增行送至 OpenAI 取得建議" : "將申請書送至 OpenAI 拆解承諾"}（需 OPENAI_API_KEY，可能產生費用）
      </label>}
      {draft && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
        我已核對原文、實作倉庫、期限及 {selected.length} 項驗收條件
      </label>}
      {error && <p role="alert" className="break-all text-sm text-destructive">{error}</p>}
      <Button disabled={isRunning || (draft ? !confirmed || !selected.length : !file && !input.trim())} onClick={draft ? verify : load}>
        {draft ? <ClipboardCheck className="mr-2 h-4 w-4" /> : null}
        {isRunning ? "處理中…" : draft ? "開始驗收" : "建立驗收草稿"}<ArrowRight className="ml-2 h-4 w-4" />
      </Button>
    </fieldset>
  </div>;
}
// [For Future AI] 編輯會清除確認狀態。原文和草稿保留在當前視窗，匯出時請視為敏感檔案。
