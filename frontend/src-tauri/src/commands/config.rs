/* __ai_context__：一般設定與 OS 憑證庫分開；舊明文 Token 寫入憑證庫成功後才移除。 */
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Default)]
pub struct AppConfig {
    pub reports_dir: String,
    #[serde(default)]
    pub token_configured: bool,
    #[serde(default, skip_serializing)]
    pub github_token: Option<String>,
    #[serde(default, skip_serializing)]
    pub clear_github_token: bool,
}
#[derive(Serialize, Deserialize)]
struct StoredConfig {
    #[serde(default = "default_reports")]
    reports_dir: String,
    #[serde(default)]
    report_roots: Vec<PathBuf>,
    #[serde(default, skip_serializing)]
    github_token: Option<String>,
}
fn default_reports() -> String {
    "reports".into()
}
impl Default for StoredConfig {
    fn default() -> Self {
        Self {
            reports_dir: default_reports(),
            report_roots: vec![],
            github_token: None,
        }
    }
}
trait Secrets {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, value: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}
static CONFIG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
struct Vault;
impl Vault {
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new("com.gcc.milestone-agent", "github-token")
            .map_err(|e| format!("Credential store: {e}"))
    }
}
impl Secrets for Vault {
    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Cannot read credential store: {e}")),
        }
    }
    fn set(&self, value: &str) -> Result<(), String> {
        Self::entry()?
            .set_password(value)
            .map_err(|e| format!("Cannot save credential: {e}"))
    }
    fn delete(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Cannot clear credential: {e}")),
        }
    }
}
fn read_stored(dir: &Path) -> Result<StoredConfig, String> {
    let path = dir.join("config.json");
    if !path.exists() {
        return Ok(StoredConfig::default());
    }
    serde_json::from_str(&fs::read_to_string(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Invalid config: {e}"))
}
fn write_stored(dir: &Path, config: &StoredConfig) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let pending = dir.join("config.json.pending");
    fs::write(
        &pending,
        serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    fs::rename(pending, dir.join("config.json")).map_err(|e| e.to_string())
}
fn migrate(dir: &Path, secrets: &impl Secrets) -> Result<StoredConfig, String> {
    let mut stored = read_stored(dir)?;
    if let Some(token) = stored.github_token.take() {
        if !token.trim().is_empty() {
            secrets.set(&token)?;
        }
        write_stored(dir, &stored)?;
    }
    Ok(stored)
}
fn root(dir: &Path, value: &str) -> PathBuf {
    dir.join(value)
}
fn save(dir: &Path, input: AppConfig, secrets: &impl Secrets) -> Result<(), String> {
    if input.reports_dir.trim().is_empty() {
        return Err("Reports directory cannot be empty".into());
    }
    let mut stored = migrate(dir, secrets)?;
    let new_root = root(dir, &input.reports_dir);
    fs::create_dir_all(&new_root).map_err(|e| format!("Reports directory: {e}"))?;
    for value in [
        dir.join("reports"),
        root(dir, &stored.reports_dir),
        new_root,
    ] {
        if !stored.report_roots.contains(&value) {
            stored.report_roots.push(value);
        }
    }
    if input.clear_github_token
        && input
            .github_token
            .as_ref()
            .is_some_and(|v| !v.trim().is_empty())
    {
        return Err("Choose either replace or clear token".into());
    }
    if input.clear_github_token {
        secrets.delete()?;
    } else if let Some(token) = input.github_token.filter(|v| !v.trim().is_empty()) {
        secrets.set(token.trim())?;
    }
    stored.reports_dir = input.reports_dir;
    write_stored(dir, &stored)
}
pub fn app_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}
pub fn reports_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app_dir(app)?;
    Ok(root(&dir, &read_stored(&dir)?.reports_dir))
}
pub fn report_roots(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    let dir = app_dir(app)?;
    let stored = read_stored(&dir)?;
    let mut roots = stored.report_roots;
    roots.push(dir.join("reports"));
    roots.push(root(&dir, &stored.reports_dir));
    roots.sort();
    roots.dedup();
    Ok(roots)
}
pub fn github_token(app: &AppHandle) -> Result<Option<String>, String> {
    let _guard = CONFIG_LOCK.lock().map_err(|e| e.to_string())?;
    migrate(&app_dir(app)?, &Vault)?;
    Vault.get()
}
#[tauri::command]
pub async fn get_app_config(app_handle: AppHandle) -> Result<AppConfig, String> {
    let _guard = CONFIG_LOCK.lock().map_err(|e| e.to_string())?;
    let stored = migrate(&app_dir(&app_handle)?, &Vault)?;
    Ok(AppConfig {
        reports_dir: stored.reports_dir,
        token_configured: Vault.get()?.is_some(),
        ..Default::default()
    })
}
#[tauri::command]
pub async fn save_app_config(config: AppConfig, app_handle: AppHandle) -> Result<(), String> {
    let _guard = CONFIG_LOCK.lock().map_err(|e| e.to_string())?;
    save(&app_dir(&app_handle)?, config, &Vault)
}
// [For Future AI] 空 Token 保留既有憑證；只有 clear_github_token 明確清除。舊報告根目錄持續可讀。

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    struct Mock {
        value: RefCell<Option<String>>,
        fail: bool,
    }
    impl Secrets for Mock {
        fn get(&self) -> Result<Option<String>, String> {
            Ok(self.value.borrow().clone())
        }
        fn set(&self, value: &str) -> Result<(), String> {
            if self.fail {
                return Err("locked".into());
            }
            *self.value.borrow_mut() = Some(value.into());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            *self.value.borrow_mut() = None;
            Ok(())
        }
    }
    fn temp() -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "gcc-config-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&p).unwrap();
        p
    }
    #[test]
    fn migration_is_secret_free_and_preserves_original_on_failure() {
        let dir = temp();
        let old = r#"{"reports_dir":"custom","github_token":"test-secret"}"#;
        fs::write(dir.join("config.json"), old).unwrap();
        assert!(migrate(
            &dir,
            &Mock {
                value: RefCell::new(None),
                fail: true
            }
        )
        .is_err());
        assert_eq!(fs::read_to_string(dir.join("config.json")).unwrap(), old);
        let vault = Mock {
            value: RefCell::new(None),
            fail: false,
        };
        migrate(&dir, &vault).unwrap();
        assert_eq!(vault.get().unwrap().as_deref(), Some("test-secret"));
        assert!(!fs::read_to_string(dir.join("config.json"))
            .unwrap()
            .contains("secret"));
        save(
            &dir,
            AppConfig {
                reports_dir: "new".into(),
                ..Default::default()
            },
            &vault,
        )
        .unwrap();
        assert!(vault.get().unwrap().is_some());
        assert!(read_stored(&dir)
            .unwrap()
            .report_roots
            .contains(&dir.join("custom")));
        save(
            &dir,
            AppConfig {
                reports_dir: "new".into(),
                clear_github_token: true,
                ..Default::default()
            },
            &vault,
        )
        .unwrap();
        assert!(vault.get().unwrap().is_none());
    }
    #[test]
    fn public_serialization_never_contains_token() {
        let c = AppConfig {
            github_token: Some("test-secret".into()),
            ..Default::default()
        };
        assert!(!serde_json::to_string(&c).unwrap().contains("test-secret"));
    }
}
