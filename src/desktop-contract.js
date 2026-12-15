/** __ai_context__：桌面資料庫記錄轉成 CLI 使用的同一份設定；不在 Rust 重做 YAML 合併。 */
import { parseConfigYaml } from './config-loader.js';
import { validateMilestones } from './phase-config.js';

export function projectConfig(project) {
  const config = parseConfigYaml(project.configYaml || '{}') || {};
  if (typeof config !== 'object' || Array.isArray(config)) throw new Error('Project YAML must be an object');
  if (config.repo && config.repo !== project.repo) throw new Error('Project YAML repo differs from the managed repository');
  const phases = project.phases || [];
  const yamlPhases = config.milestones ? validateMilestones(config.milestones) : [];
  if (yamlPhases.some(p => !phases.some(db => db.phase_id === p.id))) throw new Error('Project YAML contains an unmanaged phase');
  if (phases.length) {
    config.milestones = phases.map(p => {
      const extra = yamlPhases.find(y => y.id === p.phase_id) || {};
      const dependsOn = JSON.parse(p.depends_on || '[]');
      if (!Array.isArray(dependsOn)) throw new Error('Phase depends_on must be a JSON array');
      return { ...extra, id: p.phase_id, title: p.title, milestone: extra.milestone || config.milestone || p.title,
        dependsOn, profile: p.rules_profile || extra.profile || config.profile };
    });
  }
  if (config.milestones) config.milestones = validateMilestones(config.milestones);
  return { ...config, repo: project.repo };
}

export function desktopConfiguration(request, { reportsDir }) {
  if (request.version !== 1) throw new Error('Unsupported desktop request version');
  const config = request.project ? projectConfig(request.project) : {};
  // 桌面輸出統一由使用者設定的 reportsDir 管理，避免清單／刪除／依賴讀不同位置。
  for (const key of ['out','jsonOut','htmlOut','reportsDir']) if (config[key]) throw new Error(`Set ${key} in desktop Settings, not project YAML`);
  config.reportsDir = reportsDir;
  const overrides = Object.fromEntries(Object.entries(request.options || {}).filter(([,v]) => v !== null && v !== undefined && v !== ''));
  if (request.project) delete overrides.repo;
  for (const key of ['out', 'jsonOut', 'htmlOut', 'reportsDir', 'output_dir']) if (overrides[key]) throw new Error('Use desktop reports_dir setting');
  return { config, overrides };
}
// [For Future AI] DB 管理 id/title/dependsOn/profile；YAML 補 milestone 與來源等執行條件。不存在的階段一律拒絕。
