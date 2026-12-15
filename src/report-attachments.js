/** __ai_context__：收集 provider 及 evidence 兩處附件，去重並嵌入 JSON／HTML，報告搬移後仍可使用。 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
export async function collectReportAttachments(evidence, directory) {
  const candidates = [
    ...Object.entries(evidence.providerMeta || {}).flatMap(([source, meta]) => (meta.attachments || []).map(a => ({ ...a, source }))),
    ...(evidence.items || []).flatMap(item => (item.metadata?.attachments || []).map(a => ({ ...a, source: item.source })))
  ];
  const attachments = [], warnings = [], fileIds = new Map(); let total = 0;
  if (!candidates.length) return { attachments, warnings };
  const root = await fs.realpath(directory);
  for (const candidate of candidates) {
    try {
      if (!candidate.path) throw new Error('Missing screenshot path');
      const file = await fs.realpath(candidate.path);
      const relative = path.relative(root, file);
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Attachment outside this run');
      if (fileIds.has(file)) { fileIds.set(candidate.path, fileIds.get(file)); continue; }
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES || total + stat.size > MAX_TOTAL_BYTES) throw new Error('Attachment size limit exceeded');
      const bytes = await fs.readFile(file);
      const mimeType = bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg' : null;
      if (!mimeType) throw new Error('Unsupported attachment format');
      total += bytes.length;
      const id = crypto.createHash('sha256').update(bytes).digest('hex');
      fileIds.set(candidate.path, id);
      fileIds.set(file, id);
      if (attachments.some(a => a.id === id)) continue;
      attachments.push({ id, type: 'image', mimeType,
        source: candidate.source, url: `data:${mimeType};base64,${bytes.toString('base64')}` });
    } catch (error) { warnings.push(`Attachment unavailable (${candidate.source || 'unknown'}): ${error.message}`); }
  }
  for (const item of evidence.items || []) {
    if (item.metadata?.attachments) {
      item.metadata.attachmentIds = item.metadata.attachments.map(a => fileIds.get(a.path)).filter(Boolean);
    }
  }
  return { attachments, warnings };
}
// [For Future AI] 僅允許本次截圖目錄內 PNG/JPEG；不讀取任意 provider 路徑或遠端附件。
