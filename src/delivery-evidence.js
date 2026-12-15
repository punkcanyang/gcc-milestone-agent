/**
 * __ai_context__：只讀取已合併 PR 的實際合併提交。保留檔案與新增行位置，
 * 不下載或執行受審專案。截斷、無法判讀的變更與來源錯誤均明確標記。
 */
import { githubJson } from './proposal.js';
import { EVIDENCE_TYPES, makeTimeFilter, isIsoTimestamp } from './providers/types.js';
import { digest } from './evidence-bundle.js';

const MAX_MERGES = 20;
const MAX_COMPARISONS = 40;
const MAX_BYTES = 2 * 1024 * 1024;

function fileKind(path) {
  if (/(^|\/)(vendor|dist|build|node_modules|coverage|generated|fixtures?|__snapshots__)\/|\.min\.|\.lock$|lock\.json$/i.test(path)) return 'other';
  if (/\.(mdx?|rst|adoc|txt)$/i.test(path)) return 'docs';
  if (!/\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|swift|c|cpp|cs|h|php|rb|sol|move|vue|svelte|html|css|sql|sh|dart|scala|ex|exs|lua|zig|m|mm|r|hs|clj)$/i.test(path)) return 'other';
  if (/(^|[./_-])(__tests__|tests?|specs?|e2e)([./_-]|$)/i.test(path) || /(?:Test|Spec)\.\w+$/.test(path)) return 'test';
  return 'code';
}

// 限定在可見的 diff 內排除常見註解，保留測試名稱。這並非完整的語言解析器。
function lineFilter(kind, path) {
  const jsTest = kind === 'test' && /\.[cm]?[jt]sx?$/i.test(path);
  let block = '', pendingTitle = false;
  return value => {
    if (kind === 'docs') return value.trim();
    let code = '';
    for (let i = 0; i < value.length; i++) {
      if (block) {
        const end = value.indexOf(block, i);
        if (end < 0) break;
        i = end + block.length - 1;
        block = '';
        code += ' ';
      } else if (value.startsWith('/*', i) || value.startsWith('<!--', i)) {
        block = value[i] === '/' ? '*/' : '-->';
        i += block === '*/' ? 1 : 3;
      } else if (value.startsWith('//', i) || value[i] === '#' || value.startsWith('-- ', i)) {
        break;
      } else if (['"', "'", '`'].includes(value[i])) {
        const start = i, delimiter = value[i++];
        while (i < value.length && value[i] !== delimiter) {
          if (value[i] === '\\') i++;
          i++;
        }
        if (delimiter === '`' && i >= value.length) block = delimiter;
        code += kind === 'code' ? ' ' : value.slice(start, i + 1);
      } else code += value[i];
    }
    if (jsTest && code.trim()) {
      // 只採計測試宣告、接續的名稱或常見斷言，排除停用呼叫、空函式與一般字串常數。
      const title = pendingTitle && /^\s*['"`]/.test(code);
      pendingTitle = /^\s*(?:await\s+)?(?:test|it)\s*\(\s*$/.test(code);
      const call = /^\s*(?:await\s+)?(?:test|it|expect|assert(?:\.\w+)?)\s*\(/.test(code);
      if ((!title && !call) || /=>\s*\{\s*\}|function\s*\([^)]*\)\s*\{\s*\}|\bskip\s*:\s*true/.test(code)) return '';
    } else if (kind === 'test' && /\b(?:skip|ignore)\s*[(.]/i.test(code)) return '';
    return code.trim();
  };
}

export function changedFile(file) {
  const path = file.filename;
  if (typeof path !== 'string' || path.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Invalid changed file');
  const kind = fileKind(path);
  const base = { path, kind, status: file.status, additions: file.additions, deletions: file.deletions, lines: [] };
  if (file.status === 'removed' || file.additions === 0) return base;
  if (typeof file.patch !== 'string') return { ...base, unavailable: true };
  let line = 0, added = 0;
  let before = lineFilter(kind, path), after = lineFilter(kind, path);
  const removed = new Set();
  const normalize = value => value.replace(/\s/g, '');
  for (const raw of file.patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      before = lineFilter(kind, path);
      after = lineFilter(kind, path);
      continue;
    }
    if (raw.startsWith('-')) { removed.add(normalize(before(raw.slice(1)))); continue; }
    if (raw.startsWith(' ')) { before(raw.slice(1)); after(raw.slice(1)); line++; continue; }
    if (!raw.startsWith('+')) continue;
    if (!line) throw new Error('Missing diff hunk');
    const text = after(raw.slice(1));
    added++;
    if (text) {
      const original = raw.slice(1).trim();
      base.lines.push({ line, text: original, ...(original !== text && { matchText: text }) });
    }
    line++;
  }
  if (added !== file.additions) return { ...base, unavailable: true, lines: [] };
  base.lines = base.lines.filter(change => !removed.has(normalize(change.matchText ?? change.text)));
  return { ...base, patchHash: digest(file.patch) };
}

export function lineUrl(repo, sha, path, line) {
  return `https://github.com/${repo}/blob/${sha}/${path.split('/').map(encodeURIComponent).join('/')}#L${line}`;
}

async function mergeFiles(repo, sha) {
  const response = await githubJson(`repos/${repo}/commits/${sha}?per_page=100`);
  const data = await response.json();
  if (data.sha !== sha || !Array.isArray(data.files)) throw new Error('Invalid merge response');
  if (data.files.length > 100 || /rel="next"/.test(response.headers.get('link') || '')) throw new Error('More than 100 changed files');
  const files = data.files.map(changedFile);
  if (new Set(files.map(f => f.path)).size !== files.length) throw new Error('Duplicate file change');
  return files;
}

export async function compareRelease(repo, sha, tag) {
  const target = await (await githubJson(`repos/${repo}/commits/${encodeURIComponent(tag)}?per_page=1`)).json();
  const targetSha = target?.sha, committedAt = target?.commit?.committer?.date;
  if (!/^[a-f0-9]{40}$/.test(targetSha) || !isIsoTimestamp(committedAt)) throw new Error('Invalid release target');
  const range = sha + '...' + targetSha;
  const result = await (await githubJson(`repos/${repo}/compare/${range}?per_page=1`)).json();
  if (result?.base_commit?.sha !== sha || !['ahead','identical','behind','diverged'].includes(result.status)) {
    throw new Error('Invalid tag comparison');
  }
  return { tag, targetSha, committedAt, included: ['ahead','identical'].includes(result.status), url: `https://github.com/${repo}/compare/${range}` };
}

export async function collectDeliveryEvidence(raw, plan, { since, until }) {
  const { repo, commitments } = plan;
  const source = 'github-api';
  const inWindow = makeTimeFilter(since, until);
  const pulls = raw.items.filter(i => i.type === 'pull' && i.source === source &&
    commitments.some(c => !c.pr || c.pr === String(i.metadata.number)));
  const tags = new Set(raw.items.filter(i => i.type === 'release' && i.metadata.published === true).map(i => i.metadata.tag));
  const warn = message => {
    if (raw.statuses[source] !== 'failed') raw.statuses[source] = 'partial';
    raw.errors.push({ provider: source, message });
  };
  if (pulls.some(i => i.metadata.merged == null)) warn('PR merge state is unknown');
  const merged = pulls.filter(i => i.metadata.merged === true && inWindow(i.metadata.mergedAt));
  if (new Set(merged.map(p => p.metadata.number)).size !== merged.length) warn('收到重複的 PR 編號，無法確認合併提交。');
  for (const c of commitments) {
    if (c.expectedSha && !merged.some(p => String(p.metadata.number) === c.pr && p.metadata.mergeSha === c.expectedSha)) {
      warn(c.id + ' 原先建議的合併提交已變更或無法讀取，請重新探索。');
    }
  }
  if (merged.length > MAX_MERGES) warn('More than 20 merged PRs. Narrow the period or specify PR numbers.');
  let bytes = 0, compares = 0;
  for (const pull of merged.slice(0, MAX_MERGES)) {
    const { mergeSha: sha, number, mergedAt } = pull.metadata;
    if (!/^[a-f0-9]{40}$/.test(sha) || !Number.isSafeInteger(number) || number <= 0) {
      warn('Missing merge SHA or PR number');
      continue;
    }
    try {
      const files = await mergeFiles(repo, sha);
      bytes += Buffer.byteLength(JSON.stringify(files));
      if (bytes > MAX_BYTES) { warn('Diff limit exceeded (2 MiB). Narrow the review period.'); break; }
      const related = commitments.filter(c => !c.pr || c.pr === String(number));
      const releases = [];
      for (const tag of new Set(related.map(c => c.releaseTag).filter(t => t && tags.has(t)))) {
        if (++compares > MAX_COMPARISONS) throw new Error('Release comparison limit exceeded');
        releases.push(await compareRelease(repo, sha, tag));
      }
      raw.items.push({
        source, type: EVIDENCE_TYPES.DELIVERY_DIFF, title: `PR #${number} · ${pull.title}`,
        body: files.map(f => f.path).join('\n'), url: `https://github.com/${repo}/commit/${sha}`,
        metadata: { eventAt: mergedAt, sha, number, files, releases }
      });
      if (files.some(f => f.unavailable && related.some(c => !c.path || f.path === c.path || f.path === c.testPath))) {
        warn(`PR #${number} has a missing or truncated patch`);
      }
    } catch (error) {
      warn(`PR #${number}: ${error.message}`);
    }
  }
  raw.timings[source].completedAt = new Date().toISOString();
}
// [For Future AI] 分頁或檔案超限時不可把子集當作完整交付。
