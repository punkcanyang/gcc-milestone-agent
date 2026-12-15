/**
 * __ai_context__
 * 模組角色：不可信證據 URL 的公開網路邊界。
 * 驗證所有 DNS 結果，將連線固定至已驗證 IP；每次重新導向重新驗證。
 * 不使用先檢查 DNS 再交給 fetch 重新解析的方式，避免 DNS rebinding。
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';

const denied = new BlockList();
for (const [ip, mask] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) denied.addSubnet(ip, mask, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, mask] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) denied.addSubnet(ip, mask, 'ipv6');

export function isPublicAddress(address) {
  const family = isIP(address);
  return family === 4 ? !denied.check(address, 'ipv4') : family === 6 && globalV6.check(address, 'ipv6') && !denied.check(address, 'ipv6');
}

export function parsePublicUrl(input) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) URLs without credentials are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || (isIP(host) && !isPublicAddress(host))) throw new Error(`Blocked non-public address: ${host}`);
  return url;
}

export async function resolvePublicTarget(input, lookupImpl = lookup) {
  const url = parsePublicUrl(input);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookupImpl(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error(`Blocked non-public DNS result for ${host}`);
  return { url, address: addresses[0].address, family: addresses[0].family };
}

function requestPinned(target, { method, headers, signal, maxBytes }) {
  return new Promise((resolve, reject) => {
    const transport = target.url.protocol === 'https:' ? https : http;
    const req = transport.request(target.url, {
      method, headers, signal, agent: false,
      // TLS SNI 與 Host 仍採原 hostname；socket 只使用已核對的 IP。
      lookup: (_hostname, options, callback) => options.all
        ? callback(null, [{ address: target.address, family: target.family }])
        : callback(null, target.address, target.family),
    }, res => {
      const chunks = []; let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) { res.destroy(new Error('Public response exceeds size limit')); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

export async function publicRequest(input, { method = 'GET', headers = {}, timeoutMs = 15000, maxBytes = 10 * 1024 * 1024, followRedirects = true, signal } = {}, dependencies = {}) {
  if (!['GET', 'HEAD'].includes(method)) throw new Error('Evidence requests only allow GET or HEAD');
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason || new Error('Request cancelled'));
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('Public request timed out')), timeoutMs);
  const cleanHeaders = Object.fromEntries(Object.entries(headers).filter(([name]) => !['host','connection','content-length','authorization','cookie','proxy-authorization','accept-encoding'].includes(name.toLowerCase())));
  cleanHeaders['accept-encoding'] = 'identity';
  const work = async () => {
    let current = input;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const target = await resolvePublicTarget(current, dependencies.lookup || lookup);
      if (controller.signal.aborted) throw controller.signal.reason;
      const response = await (dependencies.request || requestPinned)(target, { method, headers: cleanHeaders, signal: controller.signal, maxBytes });
      if ([301,302,303,307,308].includes(response.status) && response.headers.location) {
        const next = new URL(response.headers.location, target.url);
        // 包含交還瀏覽器的 redirect 也必須先驗證，不能導向 file:/內網。
        await resolvePublicTarget(next, dependencies.lookup || lookup);
        if (followRedirects) { current = next; continue; }
      }
      return { ...response, url: target.url.href };
    }
    throw new Error('Too many redirects');
  };
  let onAbort;
  try {
    const cancellation = new Promise((_, reject) => {
      onAbort = () => reject(controller.signal.reason);
      if (controller.signal.aborted) onAbort();
      else controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    return await Promise.race([work(), cancellation]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
    signal?.removeEventListener('abort', abort);
  }
}

// [For Future AI] 不可改回 redirect:follow + 未固定 DNS 的 fetch；瀏覽器子資源共用此函式。
export const _internal = { requestPinned };
