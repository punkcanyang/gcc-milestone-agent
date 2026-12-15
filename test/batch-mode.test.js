import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const CLI_PATH = path.resolve(process.cwd(), 'src/cli.js');

function runCli(args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', path.resolve('test/fixtures/stage-a-fetch.mjs'), CLI_PATH, ...args], {
      env: { ...process.env, ...options.env },
      stdio: 'pipe'
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

test('CLI batch mode successfully runs, aggregates results, handles failure and outputs dashboard', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-batch-test-'));
  
  const batchConfigPath = path.join(dir, 'batch-config.yaml');
  const reportsDir = path.join(dir, 'reports');

  // 我们配置两个项目：
  // 1. success-proj: 使用 url-checker 并模拟 fetch
  // 2. fail-proj: 故意不配置 milestone，这会抛出 'milestone description is missing' 错误以验证容错
  const batchYaml = `
reportsDir: "${reportsDir.replace(/\\/g, '/')}"
projects:
  - repo: "owner/success-proj"
    milestone: "Must check url"
    providers: "url-checker"
  - repo: "owner/fail-proj"
    providers: "url-checker"
`;
  
  fs.writeFileSync(batchConfigPath, batchYaml, 'utf8');

  const { code, stdout, stderr } = await runCli(['--batch', batchConfigPath]);

  // 保留整批報告，但明確用非零結束碼回報執行錯誤。
  assert.equal(code, 1, `CLI should exit with code 1 for an invalid project. stderr: ${stderr}`);

  assert.ok(fs.readdirSync(reportsDir).some(name => name.startsWith('owner_success-proj') && name.endsWith('.json')));

  // 验证控制台输出
  assert.ok(stdout.includes('Evaluating batch project: owner/success-proj'), 'should log success-proj evaluation');
  assert.ok(stdout.includes('Evaluating batch project: owner/fail-proj'), 'should log fail-proj evaluation');
  assert.ok(stdout.includes('Batch evaluation complete!'), 'should log batch complete');

  // 验证 index.html 仪表盘是否生成
  const indexHtmlPath = path.join(reportsDir, 'index.html');
  assert.ok(fs.existsSync(indexHtmlPath), 'index.html should be created');

  const htmlContent = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.ok(htmlContent.includes('GCC Projects Verification Aggregation Dashboard') || htmlContent.includes('GCC Milestone Verification Dashboard'), 'should have correct dashboard title');
  assert.ok(htmlContent.includes('owner/success-proj'), 'should list success-proj in dashboard');
  assert.ok(htmlContent.includes('owner/fail-proj'), 'should list fail-proj in dashboard');
  assert.ok(htmlContent.includes('failed'), 'should render failed status for fail-proj');

  // 清理临时目录
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * [For Future AI]
 * 1. 關鍵假設：
 *    - CLI 執行使用 child_process.spawn 以保證環境隔離。
 *    - 批次模式下，個別專案的異常（如欄位缺失）會被 catch 且記錄為 'failed' 狀態，不中斷後續專案執行。
 * 2. 潛在邊界情況：
 *    - url-checker 在沒有 mock fetch 的情況下如果遇到真實請求可能超時，但測試中 fail-proj 會在準備階段直接報 milestone 缺失錯誤。
 *    - 路徑中斜槓在 Windows/Unix 系統下的兼容性（已用 replace 處理）。
 * 3. 模組依賴：
 *    - src/cli.js
 */
