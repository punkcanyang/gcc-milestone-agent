/*
__ai_context__
本模块作为独立的数据库子模块，负责管理 GCC Milestone Agent 桌面端本地 SQLite 数据库。
主要职能：
1. 定义持久化数据模型（Project, MilestonePhase, ProjectWithPhases, VerificationRun）。
2. 提供全局数据库状态持有者 `DbState` 以供 Tauri 状态生命周期管理。
3. 执行数据库表初始化与 Schema 管理（外键约束）。
4. 承载所有直接与数据库交互的 IPC Commands（CRUD、备份及还原操作）。
依赖关系：
- 依赖 `rusqlite` 实现 SQLite 操作。
- 依赖 `tauri::State` 进行并发锁共享。
- 依赖 `tauri::Manager` 访问应用路径目录（如 AppDataDir）。
*/

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs;
use tauri::{Manager, State};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Project {
    pub id: Option<i64>,
    pub repo: String,
    pub name: String,
    pub description: String,
    pub config_yaml: String,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MilestonePhase {
    pub id: Option<i64>,
    pub project_id: i64,
    pub phase_id: String,
    pub title: String,
    pub depends_on: String, // JSON array string
    pub rules_profile: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProjectWithPhases {
    pub project: Project,
    pub phases: Vec<MilestonePhase>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct VerificationRun {
    pub id: Option<i64>,
    pub project_id: i64,
    pub phase_id: Option<String>,
    pub status: String,
    pub score: i32,
    pub rule_pass_rate: i32,
    pub commits_count: i32,
    pub pulls_count: i32,
    pub issues_count: i32,
    pub releases_count: i32,
    pub stars: Option<i32>,
    pub forks: Option<i32>,
    pub contributors: Option<i32>,
    pub json_path: String,
    pub html_path: String,
    pub markdown_path: String,
    pub error_message: Option<String>,
    pub generated_at: String,
}

pub struct DbState(pub std::sync::Mutex<Connection>);

pub fn init_db(conn: &Connection) -> Result<(), String> {
    // 显式开启外键约束，以确保 CASCADE 删除项目时，其关联的阶段与运行记录也被级联清空
    conn.execute("PRAGMA foreign_keys = ON", [])
        .map_err(|e| format!("Failed to enable foreign keys: {}", e))?;

    // 初始化项目表
    conn.execute(
        "CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            repo TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            config_yaml TEXT NOT NULL,
            created_at TEXT NOT NULL
        )",
        [],
    )
    .map_err(|e| format!("Failed to create projects table: {}", e))?;

    // 初始化里程碑阶段表
    conn.execute(
        "CREATE TABLE IF NOT EXISTS milestone_phases (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            phase_id TEXT NOT NULL,
            title TEXT NOT NULL,
            depends_on TEXT NOT NULL,
            rules_profile TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
            UNIQUE(project_id, phase_id)
        )",
        [],
    )
    .map_err(|e| format!("Failed to create milestone_phases table: {}", e))?;

    // 初始化历史校验记录表
    conn.execute(
        "CREATE TABLE IF NOT EXISTS verification_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            phase_id TEXT,
            status TEXT NOT NULL,
            score INTEGER NOT NULL,
            rule_pass_rate INTEGER NOT NULL,
            commits_count INTEGER NOT NULL,
            pulls_count INTEGER NOT NULL,
            issues_count INTEGER NOT NULL,
            releases_count INTEGER NOT NULL,
            stars INTEGER,
            forks INTEGER,
            contributors INTEGER,
            json_path TEXT NOT NULL,
            html_path TEXT NOT NULL,
            markdown_path TEXT NOT NULL,
            error_message TEXT,
            generated_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        )",
        [],
    )
    .map_err(|e| format!("Failed to create verification_runs table: {}", e))?;

    Ok(())
}

#[tauri::command]
pub async fn create_project(
    project: Project,
    phases: Vec<MilestonePhase>,
    db: State<'_, DbState>,
) -> Result<i64, String> {
    let mut conn = db.0.lock().map_err(|e| format!("Lock error: {}", e))?;

    // 使用事务保证项目与阶段信息的原子写入
    let tx = conn
        .transaction()
        .map_err(|e| format!("Transaction error: {}", e))?;

    tx.execute(
        "INSERT INTO projects (repo, name, description, config_yaml, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        (
            &project.repo,
            &project.name,
            &project.description,
            &project.config_yaml,
            chrono::Utc::now().to_rfc3339(),
        ),
    )
    .map_err(|e| format!("Failed to insert project: {}", e))?;

    let project_id = tx.last_insert_rowid();

    for phase in phases {
        tx.execute(
            "INSERT INTO milestone_phases (project_id, phase_id, title, depends_on, rules_profile, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            (
                project_id,
                &phase.phase_id,
                &phase.title,
                &phase.depends_on,
                &phase.rules_profile,
                chrono::Utc::now().to_rfc3339(),
            ),
        ).map_err(|e| format!("Failed to insert phase {}: {}", phase.phase_id, e))?;
    }

    tx.commit().map_err(|e| format!("Commit error: {}", e))?;
    Ok(project_id)
}

#[tauri::command]
pub async fn list_projects(db: State<'_, DbState>) -> Result<Vec<ProjectWithPhases>, String> {
    let conn = db.0.lock().map_err(|e| format!("Lock error: {}", e))?;

    let mut stmt = conn
        .prepare("SELECT id, repo, name, description, config_yaml, created_at FROM projects ORDER BY id DESC")
        .map_err(|e| format!("Prepare error: {}", e))?;

    let project_rows = stmt
        .query_map([], |row| {
            Ok(Project {
                id: Some(row.get(0)?),
                repo: row.get(1)?,
                name: row.get(2)?,
                description: row.get(3)?,
                config_yaml: row.get(4)?,
                created_at: row.get(5)?,
            })
        })
        .map_err(|e| format!("Query error: {}", e))?;

    let mut result = Vec::new();
    for proj_res in project_rows {
        let proj = proj_res.map_err(|e| format!("Row error: {}", e))?;
        let proj_id = proj.id.unwrap_or_default();

        let mut p_stmt = conn
            .prepare("SELECT id, project_id, phase_id, title, depends_on, rules_profile, created_at FROM milestone_phases WHERE project_id = ?1 ORDER BY id ASC")
            .map_err(|e| format!("Prepare phase error: {}", e))?;

        let phase_rows = p_stmt
            .query_map([proj_id], |row| {
                Ok(MilestonePhase {
                    id: Some(row.get(0)?),
                    project_id: row.get(1)?,
                    phase_id: row.get(2)?,
                    title: row.get(3)?,
                    depends_on: row.get(4)?,
                    rules_profile: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })
            .map_err(|e| format!("Query phase error: {}", e))?;

        let mut phases = Vec::new();
        for p_res in phase_rows {
            phases.push(p_res.map_err(|e| format!("Phase row error: {}", e))?);
        }

        result.push(ProjectWithPhases {
            project: proj,
            phases,
        });
    }

    Ok(result)
}

#[tauri::command]
pub async fn delete_project(id: i64, db: State<'_, DbState>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| format!("Lock error: {}", e))?;

    // SQLite 外键约束在此连接级别开启，以便级联删除关联的 phases 与 runs 记录
    conn.execute("PRAGMA foreign_keys = ON", [])
        .map_err(|e| format!("Failed to enable foreign keys: {}", e))?;

    conn.execute("DELETE FROM projects WHERE id = ?1", [id])
        .map_err(|e| format!("Delete error: {}", e))?;
    Ok(())
}

#[tauri::command]
pub async fn save_run_result(
    project_id: i64,
    phase_id: Option<String>,
    json_path: String,
    html_path: String,
    markdown_path: String,
    db: State<'_, DbState>,
) -> Result<i64, String> {
    let conn = db.0.lock().map_err(|e| format!("Lock error: {}", e))?;

    let json_content =
        fs::read_to_string(&json_path).map_err(|e| format!("Failed to read JSON report: {}", e))?;
    let json: serde_json::Value = serde_json::from_str(&json_content)
        .map_err(|e| format!("Failed to parse JSON report: {}", e))?;

    validate_run_identity(&conn, project_id, phase_id.as_deref(), &json)?;

    let status = json["status"].as_str().unwrap_or("failed").to_string();
    let score = json["score"].as_i64().unwrap_or(0) as i32;
    let rule_pass_rate = json["rulePassRate"].as_i64().unwrap_or(0) as i32;

    let evidence_counts = &json["evidenceCounts"];
    let commits_count = evidence_counts["commits"].as_i64().unwrap_or(0) as i32;
    let pulls_count = evidence_counts["pulls"].as_i64().unwrap_or(0) as i32;
    let issues_count = evidence_counts["issues"].as_i64().unwrap_or(0) as i32;
    let releases_count = evidence_counts["releases"].as_i64().unwrap_or(0) as i32;

    let community = &json["communityHealth"];
    let stars = community["stars"].as_i64().map(|n| n as i32);
    let forks = community["forks"].as_i64().map(|n| n as i32);
    let contributors = community["contributors"].as_i64().map(|n| n as i32);

    let generated_at = json["generatedAt"].as_str().unwrap_or("").to_string();

    conn.execute(
        "INSERT INTO verification_runs (
            project_id, phase_id, status, score, rule_pass_rate,
            commits_count, pulls_count, issues_count, releases_count,
            stars, forks, contributors, json_path, html_path, markdown_path,
            generated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        (
            project_id,
            &phase_id,
            &status,
            score,
            rule_pass_rate,
            commits_count,
            pulls_count,
            issues_count,
            releases_count,
            stars,
            forks,
            contributors,
            &json_path,
            &html_path,
            &markdown_path,
            &generated_at,
        ),
    )
    .map_err(|e| format!("Failed to insert verification run: {}", e))?;

    Ok(conn.last_insert_rowid())
}

#[tauri::command]
pub async fn get_project_runs(
    project_id: i64,
    db: State<'_, DbState>,
) -> Result<Vec<VerificationRun>, String> {
    let conn = db.0.lock().map_err(|e| format!("Lock error: {}", e))?;

    let mut stmt = conn
        .prepare("SELECT id, project_id, phase_id, status, score, rule_pass_rate, commits_count, pulls_count, issues_count, releases_count, stars, forks, contributors, json_path, html_path, markdown_path, error_message, generated_at FROM verification_runs WHERE project_id = ?1 ORDER BY id DESC")
        .map_err(|e| format!("Prepare runs error: {}", e))?;

    let run_rows = stmt
        .query_map([project_id], |row| {
            Ok(VerificationRun {
                id: Some(row.get(0)?),
                project_id: row.get(1)?,
                phase_id: row.get(2)?,
                status: row.get(3)?,
                score: row.get(4)?,
                rule_pass_rate: row.get(5)?,
                commits_count: row.get(6)?,
                pulls_count: row.get(7)?,
                issues_count: row.get(8)?,
                releases_count: row.get(9)?,
                stars: row.get(10)?,
                forks: row.get(11)?,
                contributors: row.get(12)?,
                json_path: row.get(13)?,
                html_path: row.get(14)?,
                markdown_path: row.get(15)?,
                error_message: row.get(16)?,
                generated_at: row.get(17)?,
            })
        })
        .map_err(|e| format!("Query runs error: {}", e))?;

    let mut runs = Vec::new();
    for r_res in run_rows {
        runs.push(r_res.map_err(|e| format!("Run row error: {}", e))?);
    }

    Ok(runs)
}

#[tauri::command]
pub async fn backup_database(
    dest_path: String,
    app_handle: tauri::AppHandle,
    db: State<'_, DbState>,
) -> Result<(), String> {
    let _lock =
        db.0.lock()
            .map_err(|e| format!("Database lock error: {}", e))?;

    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    let db_path = app_dir.join("milestones.db");
    if !db_path.exists() {
        return Err("Database file does not exist".to_string());
    }

    fs::copy(&db_path, &dest_path).map_err(|e| format!("Failed to copy backup file: {}", e))?;

    Ok(())
}

#[tauri::command]
pub async fn restore_database(
    src_path: String,
    app_handle: tauri::AppHandle,
    db: State<'_, DbState>,
) -> Result<(), String> {
    let mut conn_guard =
        db.0.lock()
            .map_err(|e| format!("Database lock error: {}", e))?;

    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    let db_path = app_dir.join("milestones.db");

    let preserved = app_dir.join(format!(
        "milestones.pre-restore-{}.db",
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    restore_validated(
        &mut conn_guard,
        std::path::Path::new(&src_path),
        &db_path,
        &preserved,
    )
}

/// __ai_context__: 還原只在 SQLite transaction 中替換資料，不關閉或覆寫使用中的檔案。
/// 先讀取及驗證完整來源快照，再保存現有資料；任何寫入錯誤由 transaction 回復。
fn restore_validated(
    conn: &mut Connection,
    source: &std::path::Path,
    current: &std::path::Path,
    preserved: &std::path::Path,
) -> Result<(), String> {
    use rusqlite::{types::Value, OpenFlags};
    let source_path = source
        .canonicalize()
        .map_err(|e| format!("Invalid backup path: {e}"))?;
    let current_path = current
        .canonicalize()
        .map_err(|e| format!("Invalid database path: {e}"))?;
    if source_path == current_path {
        return Err("Backup source must differ from the active database".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let a = fs::metadata(&source_path).map_err(|e| e.to_string())?;
        let b = fs::metadata(&current_path).map_err(|e| e.to_string())?;
        if a.dev() == b.dev() && a.ino() == b.ino() {
            return Err("Backup source is the active database".into());
        }
    }
    let mut incoming = Connection::open_with_flags(&source_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Cannot open backup: {e}"))?;
    let snapshot = incoming.transaction().map_err(|e| e.to_string())?;
    let integrity: String = snapshot
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| format!("Invalid backup: {e}"))?;
    if integrity != "ok" {
        return Err(format!("Invalid backup integrity: {integrity}"));
    }
    let version: i64 = snapshot
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let current_version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if version != current_version || version != 0 {
        return Err("Unsupported backup schema version".into());
    }
    let expected = Connection::open_in_memory().map_err(|e| e.to_string())?;
    init_db(&expected)?;
    fn schema(c: &Connection) -> Result<Vec<(String, String, Option<String>)>, String> {
        let mut stmt = c.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }
    if schema(&snapshot)? != schema(&expected)? {
        return Err("Backup schema does not match this application version".into());
    }
    let violations: i64 = snapshot
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    if violations != 0 {
        return Err("Backup contains broken foreign keys".into());
    }
    // 在來源 transaction 中取得同一個一致性快照，不在驗證後重新讀取可被改寫的來源。
    let mut tables: Vec<(&str, Vec<Vec<Value>>)> = Vec::new();
    for table in [
        "projects",
        "milestone_phases",
        "verification_runs",
        "sqlite_sequence",
    ] {
        let mut stmt = snapshot
            .prepare(&format!("SELECT * FROM {table}"))
            .map_err(|e| e.to_string())?;
        let columns = stmt.column_count();
        let rows = stmt
            .query_map([], |r| {
                (0..columns)
                    .map(|i| r.get(i))
                    .collect::<Result<Vec<Value>, _>>()
            })
            .map_err(|e| e.to_string())?;
        tables.push((
            table,
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?,
        ));
    }
    // VACUUM INTO 讀取活躍連線（含 WAL），目的已存在或無法寫入時不碰原資料。
    conn.execute("VACUUM INTO ?1", [preserved.to_string_lossy().as_ref()])
        .map_err(|e| format!("Cannot preserve current database: {e}"))?;
    conn.execute_batch("PRAGMA foreign_keys = ON")
        .map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch("DELETE FROM verification_runs; DELETE FROM milestone_phases; DELETE FROM projects; DELETE FROM sqlite_sequence;").map_err(|e| e.to_string())?;
    for (table, rows) in tables {
        // 名稱來自固定陣列，所有備份資料使用參數綁定。
        for row in rows {
            let placeholders = vec!["?"; row.len()].join(",");
            tx.execute(
                &format!("INSERT INTO {table} VALUES ({placeholders})"),
                rusqlite::params_from_iter(row),
            )
            .map_err(|e| format!("Restore failed; original data retained: {e}"))?;
        }
        // AUTOINCREMENT 插入會生成 sqlite_sequence；還原備份序號前清空。
        if table == "verification_runs" {
            tx.execute("DELETE FROM sqlite_sequence", [])
                .map_err(|e| e.to_string())?;
        }
    }
    tx.commit()
        .map_err(|e| format!("Restore commit failed: {e}"))?;
    Ok(())
}

/*
[For Future AI]
1. 关键设计假设：
   - 使用 Mutex 互斥锁确保单线程对 SQLite 进行同步写。
   - PRAGMA foreign_keys = ON 必须显式在每次数据库连接打开或还原重新加载后手动配置，SQLite 本身默认关闭此配置。
2. 潜在边界情况：
   - 数据库文件损坏或没有 write 权限时，还原与写入将失败。
   - restore_database 保留連線，以 transaction 還原已驗證資料；不得改回直接覆寫檔案。
3. 外部依赖项：
   - 依赖 `tauri::Manager` 接口获取 CWD/AppData 绝对路径。
*/

#[cfg(test)]
mod restore_tests {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    static SERIAL: AtomicU64 = AtomicU64::new(0);

    fn directory() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "gcc-restore-test-{}-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap(),
            SERIAL.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn fixture(file: &Path, repo: &str) -> Connection {
        let c = Connection::open(file).unwrap();
        init_db(&c).unwrap();
        c.execute("INSERT INTO projects(repo,name,description,config_yaml,created_at) VALUES (?1,'fixture','','{}','now')", [repo]).unwrap();
        c.execute("INSERT INTO milestone_phases(project_id,phase_id,title,depends_on,created_at) VALUES (1,'M1','Ship','[]','now')", []).unwrap();
        c.execute("INSERT INTO verification_runs(project_id,phase_id,status,score,rule_pass_rate,commits_count,pulls_count,issues_count,releases_count,json_path,html_path,markdown_path,generated_at) VALUES (1,'M1','met',40,100,0,0,0,1,'a.json','a.html','a.md','now')", []).unwrap();
        c
    }
    fn repo(c: &Connection) -> String {
        c.query_row("SELECT repo FROM projects", [], |r| r.get(0))
            .unwrap()
    }
    fn still_original(c: &Connection) {
        assert_eq!(repo(c), "original/repo");
        let count: i64 = c
            .query_row("SELECT count(*) FROM verification_runs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn invalid_corrupt_missing_schema_and_future_version_preserve_active_connection() {
        for invalid in ["corrupt", "missing", "version", "foreign_keys"] {
            let dir = directory();
            let active = dir.join("active.db");
            let source = dir.join("source.db");
            let mut c = fixture(&active, "original/repo");
            if invalid == "corrupt" {
                fs::write(&source, b"not sqlite").unwrap();
            } else if invalid == "missing" {
                Connection::open(&source)
                    .unwrap()
                    .execute("CREATE TABLE wrong(id INTEGER)", [])
                    .unwrap();
            } else {
                let incoming = fixture(&source, "replacement/repo");
                if invalid == "version" {
                    incoming.execute_batch("PRAGMA user_version=999").unwrap();
                } else {
                    incoming
                        .execute_batch(
                            "PRAGMA foreign_keys=OFF; UPDATE milestone_phases SET project_id=999",
                        )
                        .unwrap();
                }
            }
            assert!(
                restore_validated(&mut c, &source, &active, &dir.join("preserved.db")).is_err()
            );
            still_original(&c);
            assert!(!dir.join("preserved.db").exists());
        }
    }

    #[test]
    fn same_path_and_unwritable_preservation_leave_original_usable() {
        let dir = directory();
        let active = dir.join("active.db");
        let source = dir.join("source.db");
        let mut c = fixture(&active, "original/repo");
        fixture(&source, "replacement/repo");
        assert!(restore_validated(&mut c, &active, &active, &dir.join("preserved.db")).is_err());
        assert!(restore_validated(
            &mut c,
            &source,
            &active,
            &dir.join("nonexistent/preserved.db")
        )
        .is_err());
        still_original(&c);
        #[cfg(unix)]
        {
            let alias = dir.join("hardlink.db");
            fs::hard_link(&active, &alias).unwrap();
            assert!(restore_validated(&mut c, &alias, &active, &dir.join("preserved.db")).is_err());
            still_original(&c);
        }
    }

    #[test]
    fn successful_restore_keeps_backup_history_sequences_and_foreign_keys() {
        let dir = directory();
        let active = dir.join("active.db");
        let source = dir.join("source.db");
        let preserved = dir.join("preserved.db");
        let mut c = fixture(&active, "original/repo");
        c.execute_batch("PRAGMA journal_mode=WAL").unwrap();
        let incoming = fixture(&source, "replacement/repo");
        incoming
            .execute(
                "UPDATE sqlite_sequence SET seq=99 WHERE name='projects'",
                [],
            )
            .unwrap();
        drop(incoming);
        restore_validated(&mut c, &source, &active, &preserved).unwrap();
        assert_eq!(repo(&c), "replacement/repo");
        still_original(&Connection::open(&preserved).unwrap());
        let sequence: i64 = c
            .query_row(
                "SELECT seq FROM sqlite_sequence WHERE name='projects'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(sequence, 99);
        c.execute("DELETE FROM projects", []).unwrap();
        for table in ["milestone_phases", "verification_runs"] {
            let count: i64 = c
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 0);
        }
    }

    #[test]
    fn write_failure_rolls_back_deletions_and_preserves_original_on_disk() {
        let dir = directory();
        let active = dir.join("active.db");
        let source = dir.join("source.db");
        let mut c = fixture(&active, "original/repo");
        fixture(&source, "replacement/repo");
        c.execute_batch("CREATE TRIGGER reject_restore BEFORE INSERT ON projects BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;").unwrap();
        assert!(restore_validated(&mut c, &source, &active, &dir.join("preserved.db")).is_err());
        still_original(&c);
        drop(c);
        still_original(&Connection::open(active).unwrap());
    }
}

// __ai_context__：入庫的專案與階段必須與報告本身一致，避免 UI 參數造成錯誤歸屬。
fn validate_run_identity(
    conn: &Connection,
    project_id: i64,
    phase_id: Option<&str>,
    report: &serde_json::Value,
) -> Result<(), String> {
    let repo: String = conn
        .query_row(
            "SELECT repo FROM projects WHERE id = ?1",
            [project_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if report["repo"].as_str() != Some(repo.as_str()) || report["phase"]["id"].as_str() != phase_id
    {
        return Err("Report repository/phase does not match managed project".into());
    }
    if let Some(phase) = phase_id {
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM milestone_phases WHERE project_id = ?1 AND phase_id = ?2)", rusqlite::params![project_id, phase], |row| row.get(0)).map_err(|e| e.to_string())?;
        if !exists {
            return Err("Report phase is not managed by this project".into());
        }
    }
    Ok(())
}
#[cfg(test)]
mod stage_b_tests {
    use super::*;
    #[test]
    fn rejects_misattributed_repo_and_phase_before_inserting_run() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        conn.execute(
            "INSERT INTO projects VALUES(1,'a/b','fixture','','{}','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO milestone_phases VALUES(1,1,'M1','First','[]',NULL,'now')",
            [],
        )
        .unwrap();
        let report = serde_json::json!({"repo":"a/b","phase":{"id":"M1"}});
        assert!(validate_run_identity(&conn, 1, Some("M1"), &report).is_ok());
        assert!(validate_run_identity(&conn, 1, Some("M2"), &report).is_err());
        assert!(validate_run_identity(&conn, 1, None, &report).is_err());
        assert!(validate_run_identity(
            &conn,
            1,
            Some("M1"),
            &serde_json::json!({"repo":"wrong/repo","phase":{"id":"M1"}})
        )
        .is_err());
    }
}
// [For Future AI] 保留 JSON 中的 phase 身分，不用分數、顯示名稱或 UI 目前選項重新推導。
