/* __ai_context__：桌面以版本化 JSON 協定呼叫共用執行核心；路徑與憑證由後端設定控制。 */
use super::{config, file_ops::move_file_to_trash, runtime};
use crate::db::{self, DbState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
static RUN_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Serialize)]
pub struct LogPayload {
    pub stream: String,
    pub line: String,
}
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct VerificationRequest {
    #[serde(default)]
    pub discover: bool,
    pub proposal: Option<Value>,
    pub plan: Option<Value>,
    pub confirm_plan: Option<bool>,
    pub plan_phase: Option<String>,
    #[serde(default)]
    pub repo: String,
    #[serde(default)]
    pub milestone: String,
    pub project_id: Option<i64>,
    pub phase: Option<String>,
    #[serde(default)]
    pub pipeline: bool,
    pub dependency_policy: Option<String>,
    pub since: Option<String>,
    pub until: Option<String>,
    pub replay_id: Option<String>,
    pub profile: Option<String>,
    pub rules_file: Option<String>,
    pub providers: Option<String>,
    pub output_dir: Option<String>,
    pub semantic_mode: Option<String>,
}
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct VerificationResult {
    pub discovery: Option<Value>,
    pub draft: Option<Value>,
    pub success: bool,
    pub summary: String,
    pub report_path: Option<String>,
    pub json_path: Option<String>,
    pub html_path: Option<String>,
    pub error: Option<String>,
    pub phase_id: Option<String>,
    pub status: Option<String>,
    #[serde(default)]
    pub runs: Vec<VerificationResult>,
}
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ReportSummary {
    pub run_id: Option<String>,
    pub phase_id: Option<String>,
    pub replay_of: Option<String>,
    pub id: String,
    pub repo: String,
    pub milestone: String,
    pub score: u32,
    pub status: String,
    pub date: String,
    pub report_path: String,
    pub json_path: Option<String>,
    pub html_path: Option<String>,
}

fn redact(line: &str, token: Option<&str>) -> String {
    match token.filter(|v| !v.is_empty()) {
        Some(value) => line.replace(value, "[REDACTED]"),
        None => line.into(),
    }
}
#[tauri::command]
pub async fn run_verification(
    request: VerificationRequest,
    app_handle: AppHandle,
    db: State<'_, DbState>,
) -> Result<VerificationResult, String> {
    let _run_guard = RUN_LOCK
        .try_lock()
        .map_err(|_| "Another verification is already running")?;
    if request.output_dir.as_ref().is_some_and(|v| !v.is_empty()) {
        return Err("Use Reports Directory in Settings".into());
    }
    if request.pipeline && request.phase.is_some() {
        return Err("Choose pipeline or a single phase".into());
    }
    validate_proposal_request(&request)?;
    let app_dir = config::app_dir(&app_handle)?;
    let reports_dir = config::reports_dir(&app_handle)?;
    fs::create_dir_all(&reports_dir).map_err(|e| e.to_string())?;
    let replay = if let Some(id) = request.replay_id.as_ref() {
        validate_replay_request(&request)?;
        let report = unique_report(&app_handle, id).await?;
        let file = report.json_path.ok_or("Missing JSON report")?;
        Some(scoped_path(
            Path::new(&file),
            &config::report_roots(&app_handle)?,
        )?)
    } else {
        None
    };
    let project = if let Some(id) = request.project_id {
        let record = db::list_projects(db.clone())
            .await?
            .into_iter()
            .find(|p| p.project.id == Some(id))
            .ok_or("Project not found")?;
        Some(
            json!({ "repo": record.project.repo, "configYaml": record.project.config_yaml, "phases": record.phases }),
        )
    } else {
        None
    };
    let message = json!({
        "version": 1, "discover": request.discover, "proposal": request.proposal, "plan": request.plan,
        "confirmPlan": request.confirm_plan, "planPhase": request.plan_phase,
        "pipeline": request.pipeline, "project": project, "replay": replay,
        "workspace": { "reportsDir": reports_dir, "profilesDir": app_dir.join("profiles") },
        "options": { "repo": request.repo, "milestone": request.milestone, "phase": request.phase,
            "since": request.since, "until": request.until,
            "profile": request.profile, "rulesFile": request.rules_file,
            "providers": request.providers, "semanticMode": request.semantic_mode,
            "dependencyPolicy": request.dependency_policy }
    });
    let engine = runtime::engine_dir(&app_handle)?;
    let token = if replay.is_none() {
        config::github_token(&app_handle)?
    } else {
        None
    };
    let mut command = runtime::command(&engine, &app_dir, token.as_deref());
    if replay.is_some() {
        command
            .env_remove("OPENAI_API_KEY")
            .env_remove("ETHERSCAN_API_KEY");
    }
    let mut child = command
        .arg(engine.join("src/desktop-bridge.js"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Cannot start packaged engine: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("Missing stdin")?;
    stdin
        .write_all(message.to_string().as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stdin.shutdown().await.map_err(|e| e.to_string())?;
    drop(stdin);
    let stdout = child.stdout.take().ok_or("Missing stdout")?;
    let stderr = child.stderr.take().ok_or("Missing stderr")?;
    let log_app = app_handle.clone();
    let log_token = token.clone();
    let stderr_task = tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        let mut errors = Vec::new();
        while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
            let line = redact(&line, log_token.as_deref());
            let _ = log_app.emit(
                "verification-log",
                LogPayload {
                    stream: "stderr".into(),
                    line: line.clone(),
                },
            );
            errors.push(line);
        }
        Ok::<_, String>(errors.join("\n"))
    });
    let mut lines = BufReader::new(stdout).lines();
    let mut runs = Vec::new();
    let mut error = None;
    let mut complete = false;
    while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
        let line = redact(&line, token.as_deref());
        let event: Value =
            serde_json::from_str(&line).map_err(|e| format!("Invalid engine event: {e}"))?;
        match event["event"].as_str() {
            Some("result") => {
                let result: VerificationResult =
                    serde_json::from_value(event["result"].clone()).map_err(|e| e.to_string())?;
                // 每一期完成立即入庫，即使後續階段被相依政策阻擋，已完成結果仍保留。
                if let Some(id) = request.project_id {
                    db::save_run_result(
                        id,
                        result.phase_id.clone(),
                        result.json_path.clone().ok_or("Missing JSON report")?,
                        result.html_path.clone().ok_or("Missing HTML report")?,
                        result
                            .report_path
                            .clone()
                            .ok_or("Missing Markdown report")?,
                        db.clone(),
                    )
                    .await?;
                }
                let _ = app_handle.emit(
                    "verification-log",
                    LogPayload {
                        stream: "stdout".into(),
                        line: result.summary.clone(),
                    },
                );
                runs.push(result);
            }
            Some("log") => {
                let _ = app_handle.emit(
                    "verification-log",
                    LogPayload {
                        stream: "stdout".into(),
                        line: event["line"].as_str().unwrap_or("").into(),
                    },
                );
            }
            Some("error") => {
                error = Some(event["message"].as_str().unwrap_or("Engine failed").into())
            }
            Some("complete") => complete = true,
            _ => return Err("Unsupported engine event".into()),
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let stderr = stderr_task.await.map_err(|e| e.to_string())??;
    let success =
        complete && error.is_none() && matches!(status.code(), Some(0 | 2)) && !runs.is_empty();
    if !success && error.is_none() {
        error = Some(format!("Engine did not complete: {stderr}"));
    }
    let mut result = runs.last().cloned().unwrap_or_default();
    result.success = success;
    result.error = error;
    result.runs = runs;
    Ok(result)
}

fn scoped_path(path: &Path, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let target = path.canonicalize().map_err(|e| e.to_string())?;
    if roots
        .iter()
        .filter_map(|r| r.canonicalize().ok())
        .any(|r| target.starts_with(r))
    {
        Ok(target)
    } else {
        Err("Report path is outside configured report directories".into())
    }
}
fn report_summary(path: &Path, json: &Value) -> Option<ReportSummary> {
    // 自訂匯出副本不屬於分期歷史，與 CLI 的相依判定使用同一份正式報告。
    if let Some(name) = json["phaseArchive"].as_str() {
        if path.file_name()?.to_str()? != name {
            return None;
        }
    }
    Some(ReportSummary {
        id: path.file_stem()?.to_string_lossy().into(),
        run_id: json["runId"].as_str().map(String::from),
        phase_id: json["phase"]["id"].as_str().map(String::from),
        replay_of: json["replayOf"].as_str().map(String::from),
        repo: json["repo"].as_str()?.into(),
        milestone: json["milestone"].as_str().unwrap_or("").into(),
        score: json["score"].as_u64().unwrap_or(0) as u32,
        status: json["status"].as_str().unwrap_or("unknown").into(),
        date: json["generatedAt"].as_str()?.into(),
        report_path: path.with_extension("md").to_string_lossy().into(),
        json_path: Some(path.to_string_lossy().into()),
        html_path: Some(path.with_extension("html").to_string_lossy().into()),
    })
}

#[tauri::command]
pub async fn list_reports(app_handle: AppHandle) -> Result<Vec<ReportSummary>, String> {
    let mut reports = Vec::new();
    let roots = config::report_roots(&app_handle)?;
    let mut seen = std::collections::HashSet::new();
    for root in &roots {
        if !root.exists() {
            continue;
        }
        for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }
            let target = scoped_path(&path, &roots)?;
            if !seen.insert(target) {
                continue;
            }
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            let json: Value = match serde_json::from_str(&content) {
                Ok(value) => value,
                Err(_) => continue,
            };
            if let Some(summary) = report_summary(&path, &json) {
                reports.push(summary);
            }
        }
    }
    reports.sort_by(|a, b| b.date.cmp(&a.date));
    Ok(reports)
}
#[tauri::command]
pub async fn read_report(report_path: String, app_handle: AppHandle) -> Result<String, String> {
    fs::read_to_string(scoped_path(
        Path::new(&report_path),
        &config::report_roots(&app_handle)?,
    )?)
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn read_report_json(json_path: String, app_handle: AppHandle) -> Result<Value, String> {
    serde_json::from_str(&read_report(json_path, app_handle).await?).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn delete_report(
    report_path: String,
    json_path: Option<String>,
    html_path: Option<String>,
    app_handle: AppHandle,
) -> Result<(), String> {
    let roots = config::report_roots(&app_handle)?;
    let mut files = Vec::new();
    for path in [Some(report_path), json_path, html_path]
        .into_iter()
        .flatten()
    {
        if Path::new(&path).exists() {
            files.push(scoped_path(Path::new(&path), &roots)?);
        }
    }
    for file in files {
        move_file_to_trash(&file, "report")?;
    }
    Ok(())
}
fn validate_proposal_request(request: &VerificationRequest) -> Result<(), String> {
    if request.discover
        && (request.plan.is_none() || request.confirm_plan.is_some() || request.semantic_mode.is_some())
    {
        return Err("Discovery requires a draft without confirmation or AI".into());
    }
    if request.proposal.is_none() && request.plan.is_none() {
        if request.confirm_plan.is_some() || request.plan_phase.is_some() {
            return Err("Missing proposal plan".into());
        }
        return Ok(());
    }
    if request.project_id.is_some()
        || request.phase.is_some()
        || request.pipeline
        || request.replay_id.is_some()
        || request.profile.is_some()
        || request.rules_file.is_some()
        || request.providers.is_some()
        || request.dependency_policy.is_some()
        || !request.repo.is_empty()
        || !request.milestone.is_empty()
        || (request.proposal.is_some()
            && (request.plan.is_some()
                || request.confirm_plan.is_some()
                || request.plan_phase.is_some()
                || request.since.is_some()
                || request.until.is_some()))
    {
        return Err("Proposal requests cannot mix execution modes".into());
    }
    if request.plan.is_some() && !request.discover && request.confirm_plan != Some(true) {
        return Err("Review and confirm the plan first".into());
    }
    Ok(())
}

fn validate_replay_request(request: &VerificationRequest) -> Result<(), String> {
    if request.pipeline
        || request.project_id.is_some()
        || request.phase.is_some()
        || !request.repo.is_empty()
        || !request.milestone.is_empty()
        || request.since.is_some()
        || request.until.is_some()
        || request.providers.is_some()
        || request.rules_file.is_some()
        || request.profile.is_some()
        || request.semantic_mode.is_some()
        || request.dependency_policy.is_some()
    {
        return Err("Replay only accepts a report ID".into());
    }
    Ok(())
}

async fn unique_report(app_handle: &AppHandle, report_id: &str) -> Result<ReportSummary, String> {
    let matches: Vec<_> = list_reports(app_handle.clone())
        .await?
        .into_iter()
        .filter(|r| r.id == report_id)
        .collect();
    if matches.len() != 1 {
        return Err("Report ID is missing or ambiguous".into());
    }
    Ok(matches.into_iter().next().unwrap())
}

#[tauri::command]
pub async fn export_pdf_report(
    report_id: String,
    dest_path: String,
    app_handle: AppHandle,
) -> Result<(), String> {
    let report = unique_report(&app_handle, &report_id).await?;
    let html = report.html_path.as_ref().ok_or("HTML report unavailable")?;
    let html = scoped_path(Path::new(html), &config::report_roots(&app_handle)?)?;
    let engine = runtime::engine_dir(&app_handle)?;
    let output = runtime::command(&engine, &config::app_dir(&app_handle)?, None)
        .arg(engine.join("src/html-to-pdf.js"))
        .arg(html)
        .arg(dest_path)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "PDF export failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ))
    }
}
// [For Future AI] exit 2 是判定不充分但報告已產生；success 僅代表執行完成。Token 不經 argv/JSON/日誌。
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summary_keeps_replay_and_phase_ids_without_guessing_legacy_phases() {
        let path = Path::new("report.json");
        let mut data = json!({"repo":"qa/repo","generatedAt":"2026-01-01","milestone":"M1"});
        let legacy = report_summary(path, &data).unwrap();
        assert!(legacy.phase_id.is_none() && legacy.replay_of.is_none());
        data["phase"] = json!({"id":"M10"});
        data["runId"] = json!("new");
        data["replayOf"] = json!("old");
        let summary = serde_json::to_value(report_summary(path, &data)).unwrap();
        assert_eq!(summary["phase_id"], "M10");
        assert_eq!(summary["run_id"], "new");
        assert_eq!(summary["replay_of"], "old");
        data["phaseArchive"] = json!("official.json");
        assert!(report_summary(path, &data).is_none());
        assert!(report_summary(Path::new("official.json"), &data).is_some());
    }
    #[test]
    fn proposal_requires_confirmation_and_cannot_write_managed_project_runs() {
        let mut request = VerificationRequest {
            plan: Some(json!({})),
            ..Default::default()
        };
        assert!(validate_proposal_request(&request).is_err());
        request.confirm_plan = Some(true);
        assert!(validate_proposal_request(&request).is_ok());
        request.project_id = Some(4);
        assert!(validate_proposal_request(&request).is_err());
        request.project_id = None;
        request.replay_id = Some("old".into());
        assert!(validate_proposal_request(&request).is_err());
    }
    #[test]
    fn discovery_is_separate_from_confirmation_and_replay() {
        let mut request = VerificationRequest { discover: true, ..Default::default() };
        assert!(validate_proposal_request(&request).is_err());
        request.plan = Some(json!({}));
        assert!(validate_proposal_request(&request).is_ok());
        request.confirm_plan = Some(true);
        assert!(validate_proposal_request(&request).is_err());
        request.confirm_plan = None;
        request.replay_id = Some("old".into());
        assert!(validate_proposal_request(&request).is_err());
    }
    #[test]
    fn replay_rejects_live_options_and_project_writes() {
        let mut request: VerificationRequest =
            serde_json::from_str(r#"{"replay_id":"report"}"#).unwrap();
        assert!(validate_replay_request(&request).is_ok());
        request.project_id = Some(42);
        assert!(validate_replay_request(&request).is_err());
        request.project_id = None;
        request.until = Some("2026-11-01".to_string());
        assert!(validate_replay_request(&request).is_err());
    }
    #[test]
    fn masks_credentials() {
        assert_eq!(
            redact("Bearer abc test", Some("abc")),
            "Bearer [REDACTED] test"
        );
    }
    #[test]
    fn rejects_paths_outside_report_root() {
        let root = std::env::temp_dir().join(format!("gcc-scope-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("report.json"), "{}").unwrap();
        assert!(scoped_path(&root.join("report.json"), &[root.clone()]).is_ok());
        assert!(scoped_path(&root.join("report.json"), &[root.join("other")]).is_err());
    }
}
