import PlainReview from "../components/PlainReview";
import { useEffect, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../components/ui/card";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  CheckCircle2,
  XCircle,
  AlertCircle,
  FileText,
  GitCommit,
  GitPullRequest,
  MessageSquare,
  Tag,
  ArrowLeft,
  ExternalLink,
  Download,
  Loader2,
} from "lucide-react";
import { useStore } from "../lib/store";
import { LoadingPage } from "../components/ui/loading";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import type { Report, Rule } from "../lib/types";
import * as api from "../lib/api";

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "met":
      return <CheckCircle2 className="h-5 w-5 text-green-500" />;
    case "partially_met":
      return <AlertCircle className="h-5 w-5 text-yellow-500" />;
    case "inconclusive":
      return <AlertCircle className="h-5 w-5 text-slate-500" />;
    case "not_met":
      return <XCircle className="h-5 w-5 text-red-500" />;
    default:
      return null;
  }
}

function StatusBadge({ status }: { status: string }) {
  const variants: Record<string, "default" | "secondary" | "destructive"> = {
    met: "default",
    partially_met: "secondary",
    not_met: "destructive",
    inconclusive: "secondary",
  };
  return (
    <Badge variant={variants[status] || "default"}>
      {status.replace("_", " ")}
    </Badge>
  );
}

function RuleEvidence({ report, rule }: { report: Report; rule: Rule }) {
  const ids = rule.result.evidenceIds?.length ? rule.result.evidenceIds : rule.result.consideredEvidenceIds;
  if (!ids?.length) return <p className="text-xs">無可引用的證據</p>;
  const selected = new Set(ids);
  const items = report.evidenceBundle?.items.filter(item => selected.has(item.id)) || [];
  return <details className="mt-1 text-xs">
    <summary>{rule.result.evidenceIds?.length ? "引用證據" : "已檢查的資料"}（{items.length} 筆，最多顯示 3 筆）</summary>
    {items.slice(0, 3).map(item => <div key={item.id} className="mt-2 break-all">
      <p>{item.source} · {item.title}</p>
      <p>{item.eventAt ? "事件 " + item.eventAt : "觀測 " + item.observedAt}</p>
      <p>{item.url}</p><code>{item.id}</code>
    </div>)}
  </details>;
}

export default function ReportViewer() {
  const { id } = useParams<{ id: string }>();
  const { currentReportId, currentReport, currentReportMarkdown, isLoadingReport, loadReport, runVerification, isRunning } =
    useStore();
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const navigate = useNavigate();
  const [replayError, setReplayError] = useState("");
  const handleReplay = async () => {
    if (!id || isRunning) return;
    setReplayError("");
    const result = await runVerification({ repo: "", milestone: "", replay_id: id });
    const copy = useStore.getState().reports.find(r => r.json_path === result.json_path);
    if (!result.success || !copy) {
      setReplayError(result.error || "無法開啟重播報告");
      return;
    }
    navigate("/report/" + encodeURIComponent(copy.id));
  };

  const handleExportPdf = async () => {
    if (!id) return;
    setIsExportingPdf(true);
    try {
      const destPath = await saveFileDialog({
        filters: [{
          name: "PDF Document",
          extensions: ["pdf"]
        }],
        defaultPath: `${id}.pdf`
      });

      if (destPath) {
        await api.exportPdfReport(id, destPath);
        alert("PDF 报告导出成功！");
      }
    } catch (error) {
      console.error("Export PDF failed:", error);
      alert("PDF 报告导出失败: " + String(error));
    } finally {
      setIsExportingPdf(false);
    }
  };

  useEffect(() => {
    if (id) {
      loadReport(id);
    }
  }, [id, loadReport]);

  if (isLoadingReport || currentReportId !== id) {
    return <LoadingPage message="Loading report..." />;
  }

  if (!currentReport && !currentReportMarkdown) {
    return (
      <div className="text-center py-16">
        <FileText className="h-12 w-12 mx-auto mb-4 text-muted-foreground opacity-50" />
        <p className="text-lg font-medium">Report not found</p>
        <p className="text-muted-foreground mb-4">
          The report you're looking for doesn't exist or has been deleted.
        </p>
        <Link to="/history">
          <Button variant="outline">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to History
          </Button>
        </Link>
      </div>
    );
  }

  const report = currentReport;

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <Link
            to="/history"
            className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center"
          >
            <ArrowLeft className="mr-1 h-4 w-4" />
            Back to History
          </Link>
          <h1 className="text-3xl font-bold tracking-tight mt-2">
            驗收報告
          </h1>
          <p className="text-muted-foreground">
            {report?.repo || "Unknown repository"}
          </p>
        </div>
        {report && (
          <div className="flex items-center gap-2">
            {report.schemaVersion === 3 && report.evidenceBundle && <Button disabled={isRunning} onClick={handleReplay}>
              離線重播並另存
            </Button>}
            <Button
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              variant="outline"
              className="flex items-center gap-2"
            >
              {isExportingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {isExportingPdf ? "Exporting PDF..." : "Export PDF"}
            </Button>
          </div>
        )}
      </div>

      {replayError && <p role="alert" className="text-destructive">{replayError}</p>}
      {/* Summary Cards */}
      {report && (
        <>
          <PlainReview report={report} />
          <Card><CardHeader><CardTitle>判讀方式：{report.semanticMode}</CardTitle></CardHeader><CardContent>
            {report.runId && <div className="space-y-1 break-all text-sm">
              <p>執行 ID　{report.runId}</p>
              {report.replayOf && <p>離線重播來源　{report.replayOf}</p>}
              <p>事件區間　{report.since || "不限"} 至 {report.until || "不限"}（含起訖）</p>
              <p>必要規則　{report.requiredStats?.passed} / {report.requiredStats?.total} 通過</p>
              {report.config?.deliveryPlan && <>
                <p>提案來源　{report.config.deliveryPlan.source.ref}</p>
                <p>確認清單 SHA-256　{report.config.deliveryPlan.planHash}</p>
                {report.evidenceBundle?.items.filter(i => i.type === "delivery_diff").map(i =>
                  <details key={i.id}>
                    <summary className="cursor-pointer">PR #{i.metadata?.number} · {i.metadata?.files?.length} 個檔案 · {i.metadata?.sha}</summary>
                    <ul>{i.metadata?.files?.map(f => <li key={f.path}>[{f.kind}] {f.path} +{f.additions} −{f.deletions} {f.unavailable && "差異不完整"}</li>)}</ul>
                  </details>)}
              </>}
              <details><summary>核對 SHA-256</summary><p>規則　{report.rulesHash}</p><p>證據　{report.evidenceHash}</p></details>
            </div>}
            {report.semanticWarnings?.map((warning, index) => <p key={index} className="text-sm text-amber-600">{warning}</p>)}
          </CardContent></Card>
          {Boolean(report.attachments?.length || report.attachmentWarnings?.length) && <Card><CardHeader><CardTitle>證據截圖</CardTitle></CardHeader><CardContent>
            {report.attachmentWarnings?.map((warning, index) => <p key={index}>{warning}</p>)}
            {report.attachments?.filter(a => /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(a.url)).map(a => <figure key={a.id}><img src={a.url} alt={a.source || "證據截圖"} className="max-w-full rounded" /><figcaption>{a.source}</figcaption></figure>)}
          </CardContent></Card>}
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Status</CardTitle>
                <StatusIcon status={report.status} />
              </CardHeader>
              <CardContent>
                <StatusBadge status={report.status} />
                <p className="mt-2 text-xs text-muted-foreground">資料收集：{report.collection?.status || "舊版報告未記錄"}</p>
                {Boolean(report.collection?.missingSources?.length) && <p className="text-xs">缺少來源：{report.collection?.missingSources.join(", ")}</p>}
                <p className="text-xs text-muted-foreground">人工審查：{report.reviewStatus === "not_reviewed" ? "尚未審查" : report.reviewStatus || "未記錄"}</p>
                {report.providerErrors?.map((error, index) => <p key={index} className="text-xs text-destructive">{error.provider}: {error.message}</p>)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">參考分數</CardTitle>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{report.score}/100</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">
                  全部規則通過率（含選填）
                </CardTitle>
                <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {report.rulePassRate}%
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">
                  Provider Bonus
                </CardTitle>
                <Tag className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  +{report.providerBonus}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Evidence Counts */}
          <Card>
            <CardHeader>
              <CardTitle>Evidence Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-4">
                <div className="flex items-center gap-3">
                  <GitCommit className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm text-muted-foreground">Commits</p>
                    <p className="text-lg font-semibold">
                      {report.evidenceCounts.commits}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <GitPullRequest className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm text-muted-foreground">
                      Pull Requests
                    </p>
                    <p className="text-lg font-semibold">
                      {report.evidenceCounts.pulls}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <MessageSquare className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm text-muted-foreground">Issues</p>
                    <p className="text-lg font-semibold">
                      {report.evidenceCounts.issues}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Tag className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm text-muted-foreground">Releases</p>
                    <p className="text-lg font-semibold">
                      {report.evidenceCounts.releases}
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Rules */}
          <Card>
            <CardHeader>
              <CardTitle>Rule Evaluation</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {report.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between rounded-lg border p-4"
                  >
                    <div className="flex items-center gap-3">
                      <StatusIcon
                        status={rule.result.semantic.verdict}
                      />
                      <div>
                        <p className="font-medium">{rule.id}</p>
                        <p className="text-sm text-muted-foreground">
                          {rule.text}
                        </p>
                        {report.runId && <p className="text-xs">{rule.required === false ? "選填" : "必要"} · {rule.result.semantic.rationale}</p>}
                        {rule.result.delivery && <div className="space-y-2 text-sm break-all">
                          <blockquote className="border-l-2 pl-3">{rule.condition?.quote}</blockquote>
                          <p>{[rule.condition?.phase, rule.condition?.amount, rule.condition?.due].filter(Boolean).join(" · ")}</p>
                          {rule.result.explainability.map((item, i) => <div key={i}>
                            <p>{item.snippet}</p><code className="select-all text-xs">{item.url}</code>
                          </div>)}
                          {rule.result.delivery.notes.map((n, i) => <p key={i}>AI 建議 · {n.note} <code className="select-all text-xs">{n.url}</code></p>)}
                        </div>}
                        {report.evidenceBundle && <RuleEvidence report={report} rule={rule} />}
                        {rule.result.evaluation && <p className="text-xs">{rule.result.evaluation.method}：{rule.result.evaluation.status}</p>}
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <p className="text-sm text-muted-foreground">
                          Confidence
                        </p>
                        <p className="font-semibold">
                          {rule.result.semantic.confidence}%
                        </p>
                      </div>
                      <StatusBadge
                        status={rule.result.semantic.verdict}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Evidence Links */}
          {report.evidenceLinks && (
            <Card>
              <CardHeader>
                <CardTitle>Evidence Links</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {report.evidenceLinks.commits.length > 0 && (
                    <div>
                      <h4 className="font-medium mb-2">Commits</h4>
                      <ul className="space-y-1">
                        {report.evidenceLinks.commits.map((url, i) => (
                          <li key={i}>
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sm text-primary hover:underline flex items-center gap-1"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {url.split("/").pop()}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {report.evidenceLinks.pulls.length > 0 && (
                    <div>
                      <h4 className="font-medium mb-2">Pull Requests</h4>
                      <ul className="space-y-1">
                        {report.evidenceLinks.pulls.map((url, i) => (
                          <li key={i}>
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sm text-primary hover:underline flex items-center gap-1"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {url.split("/").pop()}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {report.evidenceLinks.issues.length > 0 && (
                    <div>
                      <h4 className="font-medium mb-2">Issues</h4>
                      <ul className="space-y-1">
                        {report.evidenceLinks.issues.map((url, i) => (
                          <li key={i}>
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sm text-primary hover:underline flex items-center gap-1"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {url.split("/").pop()}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Raw Markdown */}
      {currentReportMarkdown && (
        <Card>
          <CardHeader>
            <CardTitle>Raw Report</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="text-sm whitespace-pre-wrap bg-muted p-4 rounded-md overflow-auto max-h-96">
              {currentReportMarkdown}
            </pre>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
