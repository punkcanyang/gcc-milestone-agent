/*
__ai_context__
本模块负责桌面客户端的规则集（Rules Profile）管理。
主要职能：
1. 定义规则集与规则条目数据模型（ProfileRule, ProfileSummary）。
2. 从物理文件目录加载内置与自定义的规则集（YAML 格式）。
3. 实现自定义规则集的可视化保存、重命名校验与物理删除（防止目录穿越与内置覆盖）。
4. 提供规则集数据结构与 YAML 纯文本的相互转换逻辑。
依赖关系：
- 依赖 `serde_yaml` 用于解析和序列化 rules 配置文件。
- 依赖 `tauri::AppHandle` 和 `tauri::Manager` 定位内置与应用专属物理目录。
*/

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

use super::file_ops::move_file_to_trash;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProfileRule {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default = "required_default")]
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<serde_json::Value>,
    #[serde(flatten)]
    pub extra: std::collections::BTreeMap<String, serde_json::Value>,
    pub source: Option<String>,
}

fn required_default() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProfileSummary {
    pub name: String,
    pub is_builtin: bool,
    pub rules: Vec<ProfileRule>,
    pub file_path: Option<String>,
}

fn find_builtin_profile_path(app_handle: &AppHandle) -> Result<PathBuf, String> {
    Ok(super::runtime::engine_dir(app_handle)?.join("profiles/gcc-allocation.yaml"))
}

fn validate_profile_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("Profile name cannot be empty".to_string());
    }

    let is_valid = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !is_valid {
        return Err(
            "Profile name can only contain alphanumeric characters, hyphens, and underscores"
                .to_string(),
        );
    }

    Ok(())
}

#[tauri::command]
pub async fn list_profiles(app_handle: AppHandle) -> Result<Vec<ProfileSummary>, String> {
    let mut summaries = Vec::new();

    let builtin_path = find_builtin_profile_path(&app_handle)?;
    let content = fs::read_to_string(&builtin_path)
        .map_err(|e| format!("Cannot load builtin profile: {e}"))?;
    summaries.push(ProfileSummary {
        name: "gcc-allocation".into(),
        is_builtin: true,
        rules: yaml_to_rules(content)?,
        file_path: Some(builtin_path.to_string_lossy().into()),
    });

    // 2. 加载用户自定义规则
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    let profiles_dir = app_dir.join("profiles");
    if !profiles_dir.exists() {
        fs::create_dir_all(&profiles_dir)
            .map_err(|e| format!("Failed to create profiles directory: {}", e))?;
    }

    let entries = fs::read_dir(&profiles_dir)
        .map_err(|e| format!("Failed to read profiles directory: {}", e))?;

    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path
            .extension()
            .is_some_and(|ext| ext == "yaml" || ext == "yml")
        {
            let name = path.file_stem().unwrap().to_string_lossy().to_string();
            if name == "gcc-allocation" {
                continue;
            }
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            let rules = yaml_to_rules(content).map_err(|e| format!("Profile {name}: {e}"))?;
            summaries.push(ProfileSummary {
                name,
                is_builtin: false,
                rules,
                file_path: Some(path.to_string_lossy().into()),
            });
        }
    }

    Ok(summaries)
}

#[tauri::command]
pub async fn save_profile(
    name: String,
    rules: Vec<ProfileRule>,
    app_handle: AppHandle,
) -> Result<String, String> {
    // 防御性安全过滤，防止通过 `../` 进行目录穿越物理写入
    validate_profile_name(&name)?;

    if name == "gcc-allocation" {
        return Err("Cannot overwrite default builtin profile".to_string());
    }

    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    let profiles_dir = app_dir.join("profiles");
    fs::create_dir_all(&profiles_dir)
        .map_err(|e| format!("Failed to create profiles directory: {}", e))?;

    let file_path = profiles_dir.join(format!("{}.yaml", name));

    #[derive(Serialize)]
    struct YamlRules {
        rules: Vec<ProfileRule>,
    }

    let yaml_payload = YamlRules { rules };
    let yaml_content = serde_yaml::to_string(&yaml_payload)
        .map_err(|e| format!("Failed to serialize rules to YAML: {}", e))?;

    fs::write(&file_path, yaml_content)
        .map_err(|e| format!("Failed to write profile file: {}", e))?;

    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn delete_profile(name: String, app_handle: AppHandle) -> Result<(), String> {
    // 删除也必须执行同一套名称校验，避免通过 `../` 指向 profiles 目录外的实体文件
    validate_profile_name(&name)?;

    if name == "gcc-allocation" {
        return Err("Cannot delete default builtin profile".to_string());
    }

    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;

    let file_path = app_dir.join("profiles").join(format!("{}.yaml", name));
    move_file_to_trash(&file_path, "profile file")?;

    Ok(())
}

#[tauri::command]
pub fn rules_to_yaml(rules: Vec<ProfileRule>) -> Result<String, String> {
    #[derive(Serialize)]
    struct YamlPayload {
        rules: Vec<ProfileRule>,
    }
    serde_yaml::to_string(&YamlPayload { rules })
        .map_err(|e| format!("Failed to serialize rules to YAML: {}", e))
}

#[tauri::command]
pub fn yaml_to_rules(yaml: String) -> Result<Vec<ProfileRule>, String> {
    #[derive(Deserialize)]
    struct YamlPayload {
        rules: Vec<ProfileRule>,
    }
    let parsed: YamlPayload =
        serde_yaml::from_str(&yaml).map_err(|e| format!("Failed to parse YAML: {}", e))?;
    Ok(parsed.rules)
}

// [For Future AI] required/condition 及未知擴充欄位必須完整往返；無法讀取規則時回報錯誤。
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn typed_rule_roundtrip_preserves_condition_required_and_extensions() {
        let yaml = "rules:\n  - id: R1\n    text: Release\n    required: false\n    condition: {type: release.exists, tag: v1.0.0}\n    futureField: keep\n";
        let first = yaml_to_rules(yaml.into()).unwrap();
        let second = yaml_to_rules(rules_to_yaml(first).unwrap()).unwrap();
        assert!(!second[0].required);
        assert_eq!(second[0].condition.as_ref().unwrap()["tag"], "v1.0.0");
        assert_eq!(second[0].extra["futureField"], "keep");
        assert!(yaml_to_rules("rules: broken".into()).is_err());
    }
}
