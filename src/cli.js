#!/usr/bin/env node
/**
 * __ai_context__
 * 模組角色：CLI 命令列入口
 * 系統位置：專案運行入口點
 * 核心職責：
 *   1. 使用 commander 定義命令列參數及選項 (如 --repo、--milestone、--phase 等)
 *   2. 載入本機設定，合併 CLI 參數與設定檔配置
 *   3. 處理單期模式下的輸出路徑解析與依賴期校驗
 *   4. 調用並執行 runMilestoneCheck，並在 finally 清理 Playwright 瀏覽器實例
 */
import { buildFollowUp } from './follow-up.js';
import { verifyReport } from './evidence-bundle.js';
import { discoverPlan } from './discovery.js';
import { quickOptions } from './quick-start.js';
import { replayReport } from './milestone-check.js';
import { Command } from 'commander';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { draftProposal, readProposal } from './proposal.js';
import { assertDistinctOutputs, executePlan, executeSingle, executePipeline } from './execution.js';
import { protectPhaseHistory } from './phase-reports.js';
import { closeBrowser } from './providers/browser-runner.js';
import { loadConfig, mergeOptions, parseConfigYaml } from './config-loader.js';
import { renderBatchDashboardHtml } from './html-report.js';

const program = new Command();

program
  .name('milestone-agent')
  .description('Milestone proof collector for GCC grant workflows')
  .option('--follow-up <report.json>', 'Print a team request from a verified proposal report offline')
  .option('--quick <repo>', 'Check the last 30 days of repository activity using a GitHub URL or owner/name')
  .option('--discover <plan>', 'Suggest matching GitHub evidence for a draft without running verification')
  .option('--config <path>', 'Config file path (default: .gcc-milestone.yaml)')
  .option('--proposal <source>', 'Import GitHub Issue/Discussion, Markdown, text or PDF. Use - for stdin')
  .option('--plan-out <path>', 'Save an editable proposal draft to a new JSON file')
  .option('--plan <path>', 'Verify a reviewed JSON proposal')
  .option('--confirm-plan', 'Confirm the reviewed commitments and criteria for this run')
  .option('--plan-phase <id>', 'Limit verification to one proposal phase')
  .option('--repo <owner/name>', 'GitHub repository, e.g. octocat/hello-world')
  .option('--milestone <text>', 'Milestone definition text')
  .option('--pipeline', 'Run configured phases in dependency order')
  .option('--dependency-policy <policy>', 'warn | require-met (default: warn)')
  .option('--phase <id>', 'Milestone phase id from .gcc-milestone.yaml')
  .option('--since <date>', 'Inclusive event start (ISO date or timestamp with timezone)')
  .option('--until <date>', 'Inclusive event end (ISO date or timestamp with timezone)')
  .option('--replay <report.json>', 'Re-evaluate archived evidence offline, optionally with --rules-file')
  .option('--out <path>', 'Output markdown report path')
  .option('--json-out <path>', 'Optional JSON report output path')
  .option('--html-out <path>', 'Optional HTML report output path')
  .option('--reports-dir <path>', 'Directory for phase reports and dependency lookup')
  .option('--rules-file <path>', 'Optional YAML rules file path')
  .option('--profile <name>', 'Built-in profile name (e.g. gcc-allocation)')
  .option('--providers <list>', 'Comma-separated list of evidence providers (default: github-api)')
  .option('--twitter-handle <handle>', 'Twitter handle to check for social metrics')
  .option('--contract-address <address>', 'Smart contract address to verify')
  .option('--etherscan-url <url>', 'Etherscan-compatible API URL')
  .option('--article-urls <urls>', 'Comma-separated list of article URLs to crawl and verify')
  .option('--discord-invite <code_or_url>', 'Discord invite code or URL to check community metrics')
  .option('--telegram-group <username_or_url>', 'Telegram group username or URL to check community metrics')
  .option('--semantic-mode <mode>', 'Semantic mode: heuristic | llm (default: heuristic)')
  .option('--llm-model <name>', 'OpenAI model when --semantic-mode llm is used (default: gpt-5-mini)')
  .option('--batch <path>', 'Optional batch config file path')
  .action(async (options) => {
    try {
      if (options.followUp != null) {
        if (Object.keys(options).length !== 1) throw new Error('Use --follow-up alone');
        const report = JSON.parse(await fs.readFile(options.followUp, 'utf8'));
        verifyReport(report);
        const draft = buildFollowUp(report);
        if (!draft) throw new Error('請提供提案驗收報告。倉庫活動無法判斷功能補件。');
        for (const note of draft.reviewer) console.error('評審先查證 · ' + note);
        if (draft.text) console.log(draft.text);
        else console.error('目前沒有可交給團隊的補件項目。');
        return;
      }
      if (options.quick != null || options.discover != null) {
        const allowed = options.quick != null ? ['quick', 'reportsDir'] : ['discover', 'planPhase', 'since', 'until'];
        if (Object.keys(options).some(k => !allowed.includes(k))) throw new Error('Conflicting quick or discovery options');
        if (options.quick != null) {
          const result = await executeSingle({ ...quickOptions(options.quick), reportsDir: options.reportsDir },
            {}, { automaticOutputs: true });
          console.log(result.summary);
          console.log(result.payload.plainReview.note);
          console.log('Reports:', result.reportPath, result.jsonReportPath, result.htmlReportPath);
          process.exitCode = result.exitCode;
        } else {
          const draft = JSON.parse(await fs.readFile(options.discover, 'utf8'));
          const evidence = await discoverPlan(draft, options);
          process.stdout.write(JSON.stringify(evidence, null, 2) + '\n');
          if (evidence.warnings.length) process.exitCode = 2;
        }
        return;
      }
      if (options.proposal || options.plan) {
        const allowed = new Set(['semanticMode', 'llmModel', ...(options.proposal
          ? ['proposal','planOut','repo']
          : ['plan','confirmPlan','planPhase','since','until','out','jsonOut','htmlOut','reportsDir'])]);
        for (const key of Object.keys(options)) if (!allowed.has(key)) throw new Error('Conflicting proposal option: ' + key);
        if (options.proposal) {
          const draft = await draftProposal(await readProposal(options.proposal), options);
          const contents = JSON.stringify(draft, null, 2) + '\n';
          if (!options.planOut) process.stdout.write(contents);
          else {
            await fs.writeFile(options.planOut, contents, { flag: 'wx', mode: 0o600 });
            console.log(`Draft: ${options.planOut} (${draft.commitments.length} items). Review the source, repo, scope and checks before using --confirm-plan.`);
          }
        } else {
          const plan = JSON.parse(await fs.readFile(options.plan, 'utf8'));
          const result = await executePlan(plan, options, { automaticOutputs: true });
          console.log(result.summary);
          for (const rule of result.payload.rules) console.log(`${rule.id} [${rule.result.semantic.verdict}] ${rule.text} — ${rule.result.semantic.rationale}`);
          console.log('Reports:', result.reportPath, result.jsonReportPath, result.htmlReportPath);
          process.exitCode = result.exitCode;
        }
        return;
      }
      if (options.confirmPlan || options.planOut || options.planPhase) throw new Error('Missing --proposal or --plan');
      if (options.replay) {
        await assertDistinctOutputs([options, { jsonOut: options.replay }]);
        const result = await replayReport(options);
        console.log(result.summary);
        console.log('Offline replay written:', result.reportPath, result.jsonReportPath, result.htmlReportPath || '');
        process.exitCode = result.exitCode;
        return;
      }
      if (options.batch && options.pipeline) throw new Error('--batch cannot be combined with --pipeline');
      if (options.batch) {
        const batchPath = path.resolve(process.cwd(), options.batch);
        if (!fsSync.existsSync(batchPath)) {
          console.error(`[milestone-agent] --batch file not found: ${options.batch}`);
          process.exit(1);
        }
        const batchRaw = fsSync.readFileSync(batchPath, 'utf8');
        const batchConfig = parseConfigYaml(batchRaw);
        if (!batchConfig || typeof batchConfig !== 'object' || !Array.isArray(batchConfig.projects)) {
          console.error('[milestone-agent] batch config must define a "projects" array');
          process.exit(1);
        }

        const globalConfig = loadConfig(process.cwd(), options.config);

        const defaultReportsDir = options.reportsDir || batchConfig.reportsDir || globalConfig.reportsDir || 'reports';
        const indexHtmlPath = path.resolve(defaultReportsDir, 'index.html');

        const batchResults = [];
        const { batch: _batch, ...explicitCli } = options;
        const jobs = [];

        for (const proj of batchConfig.projects) {
          if (!proj.repo) {
            console.warn('[milestone-agent] skipping project without "repo" field');
            continue;
          }

          const projOptions = { ...explicitCli, repo: proj.repo, milestone: options.milestone || proj.milestone, phase: options.phase || proj.phase };

          const projMilestones = proj.milestones || batchConfig.milestones || globalConfig.milestones;
          const projConfig = {
            ...globalConfig,
            ...batchConfig,
            ...proj,
            milestones: projMilestones
          };
          jobs.push({ proj, projOptions, projConfig });
        }

        // 分期不可改寫輸出設定。整批先比對最終指定的路徑，避免先寫完才發現覆寫。
        const outputs = jobs.map(({ projOptions, projConfig }) => {
          const { repo, out, jsonOut, htmlOut, phase, reportsDir } = mergeOptions(projOptions, projConfig);
          const automaticDir = phase || !out || !jsonOut || !htmlOut ? reportsDir || defaultReportsDir : null;
          return { repo, out, jsonOut, htmlOut, automaticDir };
        });
        await assertDistinctOutputs([...outputs, { htmlOut: indexHtmlPath }]);
        await protectPhaseHistory(indexHtmlPath);
        for (const { proj, projOptions, projConfig } of jobs) {
          console.log(`\n========================================`);
          console.log(`[milestone-agent] Evaluating batch project: ${proj.repo}`);
          console.log(`========================================`);
          try {
            const result = await executeSingle(projOptions, { ...projConfig, reportsDir: projConfig.reportsDir || defaultReportsDir }, { automaticOutputs: true });
            console.log(result.summary);
            if (result.exitCode) process.exitCode = Math.max(process.exitCode || 0, result.exitCode);

            const relReportPath = result.reportPath ? path.relative(defaultReportsDir, result.reportPath) : null;
            const relHtmlReportPath = result.htmlReportPath ? path.relative(defaultReportsDir, result.htmlReportPath) : null;

            batchResults.push({
              repo: proj.repo,
              phaseId: result.payload.phase?.id || null,
              phaseTitle: result.payload.phase?.title || null,
              milestoneText: result.payload.milestone,
              status: result.payload.status,
              score: result.payload.score,
              generatedAt: result.payload.generatedAt,
              reportPath: relReportPath,
              htmlReportPath: relHtmlReportPath
            });
          } catch (err) {
            process.exitCode = 1;
            console.error(`[milestone-agent] Failed evaluating project ${proj.repo}:`, err.message);
            batchResults.push({
              repo: proj.repo,
              phaseId: proj.phase || null,
              phaseTitle: null,
              milestoneText: proj.milestone || '',
              status: 'failed',
              score: 0,
              generatedAt: new Date().toISOString(),
              reportPath: null,
              htmlReportPath: null,
              error: err.message
            });
          }
        }

        const dashboardPayload = {
          projects: batchResults,
          counts: { complete: batchResults.filter(p => !['failed', 'inconclusive'].includes(p.status)).length, failed: batchResults.filter(p => p.status === 'failed').length, inconclusive: batchResults.filter(p => p.status === 'inconclusive').length },
          generatedAt: new Date().toISOString()
        };
        console.log(`[milestone-agent] Batch counts: ${JSON.stringify(dashboardPayload.counts)}`);
        if (dashboardPayload.counts.failed) process.exitCode = 1;
        const dashboardHtml = renderBatchDashboardHtml(dashboardPayload);
        await fs.mkdir(path.dirname(indexHtmlPath), { recursive: true });
        await fs.writeFile(indexHtmlPath, dashboardHtml, 'utf8');

        console.log(`\n========================================`);
        console.log(`[milestone-agent] Batch evaluation complete!`);
        console.log(`Aggregation Dashboard written: ${indexHtmlPath}`);
        console.log(`========================================`);
      } else {
        const config = loadConfig(process.cwd(), options.config);
        if (options.pipeline) {
          if (options.phase) throw new Error('--pipeline and --phase cannot be combined');
          await executePipeline(options, config, { automaticOutputs: true }, result => {
            console.log(result.summary);
            if (result.exitCode) process.exitCode = result.exitCode;
          });
          return;
        }
        const result = await executeSingle(options, config);
        console.log(result.summary);
        process.exitCode = result.exitCode || 0;
        console.log(`Report written: ${result.reportPath}`);
        if (result.jsonReportPath) {
          console.log(`JSON report written: ${result.jsonReportPath}`);
        }
        if (result.htmlReportPath) {
          console.log(`HTML report written: ${result.htmlReportPath}`);
        }
      }
    } finally {
      await closeBrowser();
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error('[milestone-agent] failed:', err.message);
  process.exit(1);
});

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - 作為 node 可執行腳本入口 (#!/usr/bin/env node)。
 *    - 始終在 finally 區塊中執行 `await closeBrowser()` 以防瀏覽器進程洩漏。
 *    - CLI 參數會被 commander 自動處理為 camelCase 變數名（例如 `--json-out` 變為 `options.jsonOut`）。
 * 2. 潛在邊界情況：
 *    - 當 `--repo` 或 `--milestone` 缺失時，將會輸出錯誤訊息並以 code 1 結束處理。
 *    - 當 `--phase` 指定的期號在設定檔中不存在時，由 resolveOptions 內部拋出錯誤，並在 program.parseAsync 的 catch 中捕獲並印出。
 * 3. 模組依賴：
 *    - commander
 *    - config-loader.js (載入配置)
 *    - milestone-check.js (執行里程碑驗證)
 *    - phase-reports.js (單期輸出路徑解析及跨期依賴檢測)
 *    - providers/browser-runner.js (關閉瀏覽器)
 */

