#!/usr/bin/env node
/** __ai_context__：桌面 stdin JSON 協定；stdout 僅輸出事件 JSON，憑證不進協定或報告。 */
import crypto from 'node:crypto';
import path from 'node:path';
import { discoverPlan } from './discovery.js';
import { replayReport } from './milestone-check.js';
import { desktopConfiguration } from './desktop-contract.js';
import { draftProposal, proposalInput } from './proposal.js';
import { executePlan, executeSingle, executePipeline } from './execution.js';
import { closeBrowser } from './providers/browser-runner.js';

const emit = event => process.stdout.write(JSON.stringify(event) + '\n');
console.log = (...args) => emit({ event: 'log', line: args.join(' ') });
try {
  const chunks = []; let size = 0;
  for await (const chunk of process.stdin) { size += chunk.length; if (size > 12 * 1024 * 1024) throw new Error('Desktop request too large'); chunks.push(chunk); }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (request.proposal == null && size > 1024 * 1024) throw new Error('Desktop request too large');
  const { config, overrides } = desktopConfiguration(request, request.workspace);
  const resultEvent = result => {
    emit({ event: 'result', result: { success: true, summary: result.summary, report_path: result.reportPath, json_path: result.jsonReportPath, html_path: result.htmlReportPath, phase_id: result.payload.phase?.id || null, status: result.payload.status, exit_code: result.exitCode } });
    if (result.exitCode) process.exitCode = result.exitCode;
  };
  if (request.discover != null && typeof request.discover !== 'boolean') throw new Error('Invalid discovery mode');
  if (request.discover && (!request.plan || request.confirmPlan != null || request.proposal != null || overrides.semanticMode)) {
    throw new Error('Discovery requires a draft without confirmation or AI');
  }
  if (request.proposal != null || request.plan != null) {
    if (request.replay != null || request.pipeline || request.project ||
        Object.keys(overrides).some(k => !['since', 'until', 'semanticMode'].includes(k))) {
      throw new Error('Proposal requests cannot mix execution modes');
    }
    if (request.proposal != null) {
      if (request.plan != null || request.confirmPlan != null || request.planPhase != null || overrides.since || overrides.until) {
        throw new Error('Import and verification are separate steps');
      }
      const { url, text, pdf, name } = request.proposal;
      const source = await proposalInput({ url, text, name, pdf: pdf == null ? undefined : Buffer.from(pdf, 'base64') });
      const draft = await draftProposal(source, overrides);
      emit({ event: 'result', result: { success: true, draft, summary: 'Draft ready for review' } });
    } else if (request.discover) {
      const discovery = await discoverPlan(request.plan, { ...overrides, planPhase: request.planPhase });
      emit({ event: 'result', result: { success: true, discovery, summary: 'Evidence ready for review' } });
    } else {
      resultEvent(await executePlan(request.plan, { ...overrides, reportsDir: config.reportsDir,
        confirmPlan: request.confirmPlan, planPhase: request.planPhase }, { automaticOutputs: true }));
    }
  } else if (request.replay != null) {
    if (request.pipeline || request.project || Object.keys(overrides).length) throw new Error('Replay only accepts a report ID');
    const base = path.join(config.reportsDir, 'replay-' + crypto.randomUUID());
    resultEvent(await replayReport({ replay: request.replay, out: base + '.md', jsonOut: base + '.json', htmlOut: base + '.html' }));
  } else if (request.pipeline) await executePipeline(overrides, config, { automaticOutputs: true, profilesDir: request.workspace.profilesDir }, resultEvent);
  else resultEvent(await executeSingle(overrides, config, { automaticOutputs: true, profilesDir: request.workspace.profilesDir }));
  emit({ event: 'complete' });
} catch (error) {
  emit({ event: 'error', message: error.message });
  process.exitCode = 1;
} finally { await closeBrowser(); }
// [For Future AI] 不讀啟動目錄的隱含設定；桌面由明確 workspace 與 project 形成設定。
