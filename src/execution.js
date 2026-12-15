/**
 * __ai_context__：CLI 與桌面共用的設定解析、相依政策與執行流程。
 * 憑證僅來自子行程環境，不接受設定中的 Token。所有路徑有明確基準。
 */
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { resolveOptions } from './config-loader.js';
import { validateMilestones } from './phase-config.js';
import { detectDependencyWarnings, resolvePhaseOutputPaths, formatPhaseTimestamp } from './phase-reports.js';
import { confirmPlan } from './proposal.js';
import { snapshotPath } from './snapshot-store.js';
import { runMilestoneCheck } from './milestone-check.js';

export function orderedPhases(milestones) {
  const phases = validateMilestones(milestones);
  const byId = new Map(phases.map(p => [p.id, p]));
  const done = new Set(), order = [];
  const visit = p => { if (done.has(p.id)) return; p.dependsOn.forEach(id => visit(byId.get(id))); done.add(p.id); order.push(p); };
  phases.forEach(visit);
  return order;
}

// 檔案還沒建立時，以最近存在的父目錄和剩餘路徑辨識目標。
// 使用裝置與 inode 也能辨識符號連結與同一檔案的硬連結。
async function outputIdentity(file, directory) {
  let current = path.resolve(file);
  const suffix = [];
  while (true) {
    try {
      const stat = await fs.stat(current, { bigint: true });
      if (!suffix.length && stat.isDirectory() !== directory) {
        throw new Error(`Output path collision: ${file} must be a ${directory ? 'directory' : 'file'}`);
      }
      const { dev, ino } = stat;
      let name = suffix.join('/');
      if (process.platform === 'darwin' || process.platform === 'win32') name = name.normalize('NFC').toLowerCase();
      return `${dev}:${ino}/${name}`;
    } catch (error) {
      if (error.code !== 'ENOENT' || path.dirname(current) === current) throw error;
      const entry = await fs.lstat(current).catch(err => {
        if (err.code !== 'ENOENT') throw err;
      });
      if (entry?.isSymbolicLink()) throw new Error(`Unresolved output symlink: ${current}`);
      suffix.unshift(path.basename(current));
      current = path.dirname(current);
    }
  }
}

export async function assertDistinctOutputs(groups) {
  const files = new Map();
  const directories = new Map();
  const reservedSnapshots = new Set();
  for (const [index, group] of groups.entries()) {
    const targets = { out: group.out, jsonOut: group.jsonOut, htmlOut: group.htmlOut, phaseJsonOut: group.phaseJsonOut };
    // 同一個 repo 的不同期別共用趨勢快照。不同 repo 即使正規化後同名也不能共用。
    if (group.repo && !reservedSnapshots.has(group.repo)) {
      targets.snapshot = snapshotPath(group.repo);
      reservedSnapshots.add(group.repo);
    }
    if (group.automaticDir) targets.automaticDir = group.automaticDir;
    for (const [key, file] of Object.entries(targets)) {
      if (!file || (key === 'phaseJsonOut' && file === group.jsonOut)) continue;
      const directory = key === 'automaticDir';
      const identity = await outputIdentity(file, directory);
      const label = `${group.repo || 'dashboard'} (#${index + 1}) ${key}`;
      const conflict = files.get(identity) || (!directory && directories.get(identity));
      if (conflict) throw new Error(`Output path collision: ${conflict} and ${label} target ${file}. Use distinct paths or automatic output names.`);
      // identity 是最近存在的 inode 加上尚未建立的路徑，以 / 分隔。
      const parts = identity.split('/');
      for (let i = 2; i < parts.length; i++) {
        const parent = parts.slice(0, i).join('/');
        if (files.has(parent)) throw new Error(`Output path collision: ${files.get(parent)} is a parent of ${label} (${file})`);
        directories.set(parent, label);
      }
      (directory ? directories : files).set(identity, label);
    }
  }
}

export async function prepareExecution(overrides, config = {}, { cwd = process.cwd(), automaticOutputs = false, profilesDir } = {}) {
  if (config.milestones) validateMilestones(config.milestones);
  const options = resolveOptions(overrides, config);
  // 只允許分期路徑解析器指定歷史報告副本。
  delete options.phaseJsonOut;
  delete options.automaticDir;
  if (!options.repo) throw new Error('--repo is required');
  if (!options.milestone) throw new Error('--milestone is required');
  if (profilesDir && options.profile && options.profile !== 'gcc-allocation' && !options.rulesFile) {
    if (!/^[A-Za-z0-9_-]+$/.test(options.profile)) throw new Error('Invalid custom profile name');
    const names = (await fs.readdir(profilesDir)).filter(name => name === `${options.profile}.yaml` || name === `${options.profile}.yml`);
    if (names.length !== 1) throw new Error(`Custom profile unavailable or ambiguous: ${options.profile}`);
    options.rulesFile = path.join(profilesDir, names[0]);
  }
  options.dependencyPolicy ||= 'warn';
  if (!['warn', 'require-met'].includes(options.dependencyPolicy)) throw new Error('dependencyPolicy must be warn or require-met');
  options.reportsDir = path.resolve(cwd, options.reportsDir || 'reports');
  for (const key of ['rulesFile', 'out', 'jsonOut', 'htmlOut']) if (options[key]) options[key] = path.resolve(cwd, options[key]);
  if (options.phase) {
    Object.assign(options, resolvePhaseOutputPaths({ ...options, cwd, phaseId: options.phase.id, timestamp: `${formatPhaseTimestamp()}_${crypto.randomUUID().slice(0, 8)}` }));
    options.dependencyWarnings = await detectDependencyWarnings({ ...options, requireMet: options.dependencyPolicy === 'require-met' });
    if (options.dependencyPolicy === 'require-met' && options.dependencyWarnings.length) {
      throw new Error(`Phase ${options.phase.id} blocked: ${options.dependencyWarnings.join('; ')}`);
    }
  } else if (automaticOutputs) {
    const name = `${String(options.repo).replace(/[^A-Za-z0-9_-]/g, '_')}-${crypto.randomUUID()}`;
    for (const [key, ext] of [['out','md'],['jsonOut','json'],['htmlOut','html']]) options[key] ||= path.join(options.reportsDir, `${name}.${ext}`);
  } else options.out ||= path.resolve(cwd, 'report.md');
  await assertDistinctOutputs([options]);
  return options;
}

export async function executePlan(plan, options, context) {
  const confirmed = confirmPlan(plan, options);
  const { since, until, semanticMode, llmModel, out, htmlOut, jsonOut, reportsDir } = options;
  const run = await prepareExecution({
    repo: confirmed.repo, milestone: [confirmed.project, confirmed.phase].filter(Boolean).join(' · '),
    providers: 'github-api,github-actions', since, until, semanticMode, llmModel, out, htmlOut, jsonOut, reportsDir
  }, {}, context);
  if (options.plan) await assertDistinctOutputs([run, { jsonOut: options.plan }]);
  return runMilestoneCheck(run, confirmed);
}

export async function executeSingle(overrides, config, context) {
  const options = await prepareExecution(overrides, config, context);
  return runMilestoneCheck(options);
}

export async function executePipeline(overrides, config, context, onResult = () => {}) {
  if (overrides.phase) throw new Error('Pipeline and single phase cannot be combined');
  for (const key of ['out', 'jsonOut', 'htmlOut']) if (overrides[key] || config[key]) throw new Error(`Pipeline requires per-phase output paths; remove ${key}`);
  const order = orderedPhases(config.milestones);
  if (!order.length) throw new Error('Pipeline requires at least one phase');
  const results = [];
  for (const phase of order) {
    // 每一期從同一份設定重新解析，不沿用上一期的規則或路徑。
    const result = await executeSingle({ ...overrides, phase: phase.id }, config, context);
    results.push(result);
    await onResult(result);
    // 不以活動分數中止；require-met 在遇到相依條件未滿足時明確中止，保留已完成報告。
  }
  return results;
}
// [For Future AI] 不在桌面或 React 另寫拓樸排序；相依政策預設 warn，嚴格政策必須明確指定。
