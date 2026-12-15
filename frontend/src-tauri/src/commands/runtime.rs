/* __ai_context__：明確使用打包的 Node、JS 與 Chromium，不搜尋 CWD 或系統 PATH。 */
use std::path::{Path, PathBuf};
use tauri::AppHandle;
#[cfg(not(debug_assertions))]
use tauri::Manager;

pub fn engine_dir(_app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/engine");
    #[cfg(not(debug_assertions))]
    let root = _app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("engine");
    validate(&root)?;
    Ok(root)
}
pub fn validate(root: &Path) -> Result<(), String> {
    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(root.join("manifest.json"))
            .map_err(|e| format!("Packaged engine missing; run prepare:engine: {e}"))?,
    )
    .map_err(|e| e.to_string())?;
    let platform = if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(target_os = "windows") {
        "win32"
    } else {
        "linux"
    };
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86_64") {
        "x64"
    } else {
        std::env::consts::ARCH
    };
    if manifest["platform"] != platform || manifest["arch"] != arch {
        return Err("Packaged engine platform/architecture mismatch".into());
    }
    for file in [
        "src/desktop-bridge.js",
        "src/html-to-pdf.js",
        "profiles/gcc-allocation.yaml",
        if cfg!(windows) {
            "bin/node.exe"
        } else {
            "bin/node"
        },
    ] {
        if !root.join(file).is_file() {
            return Err(format!("Packaged engine missing {file}"));
        }
    }
    Ok(())
}
pub fn command(root: &Path, cwd: &Path, token: Option<&str>) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(root.join(if cfg!(windows) {
        "bin/node.exe"
    } else {
        "bin/node"
    }));
    command
        .current_dir(cwd)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("GITHUB_TOKEN")
        .env_remove("GH_TOKEN")
        .env("PLAYWRIGHT_BROWSERS_PATH", root.join("browsers"));
    if let Some(value) = token {
        command.env("GITHUB_TOKEN", value);
    }
    command
}
// [For Future AI] 開發版也必須先 prepare:engine；資源不存在直接報錯，不改用其他引擎。

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn command_uses_absolute_runtime_explicit_cwd_and_secret_environment_only() {
        let root = std::env::temp_dir().join("engine");
        let cwd = std::env::temp_dir().join("appdata");
        let cmd = command(&root, &cwd, Some("test-secret"));
        let std = cmd.as_std();
        assert_eq!(
            std.get_program(),
            root.join(if cfg!(windows) {
                "bin/node.exe"
            } else {
                "bin/node"
            })
        );
        assert_eq!(std.get_current_dir(), Some(cwd.as_path()));
        assert!(std.get_args().all(|arg| arg != "test-secret"));
        let env: std::collections::HashMap<_, _> = std
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().to_string(),
                    v.map(|s| s.to_string_lossy().to_string()),
                )
            })
            .collect();
        assert_eq!(env["GITHUB_TOKEN"].as_deref(), Some("test-secret"));
        assert_eq!(env["GH_TOKEN"], None);
        assert_eq!(env["NODE_OPTIONS"], None);
        assert_eq!(
            env["PLAYWRIGHT_BROWSERS_PATH"],
            Some(root.join("browsers").to_string_lossy().into())
        );
        let no_token = command(&root, &cwd, None);
        assert!(no_token
            .as_std()
            .get_envs()
            .any(|(k, v)| k == "GITHUB_TOKEN" && v.is_none()));
        assert!(validate(&root.join("missing")).is_err());
    }
}
