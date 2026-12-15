import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { isPublicAddress, parsePublicUrl, publicRequest, _internal } from '../src/providers/public-network.js';

for (const address of ['127.0.0.1','10.2.3.4','172.16.0.1','192.168.0.1','169.254.169.254','100.64.0.1','0.0.0.0','224.0.0.1','::1','::','::ffff:127.0.0.1','fe80::1','fc00::1','2002:7f00:1::','64:ff9b::7f00:1','2001:db8::1']) {
  test(`R07: blocks non-public address ${address}`, () => assert.equal(isPublicAddress(address), false));
}

test('R07: public IPv4/IPv6 accepted; credentials, schemes and alternate loopback encodings blocked', () => {
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  for (const url of ['file:///etc/passwd','ftp://example.org','http://user:pass@example.org','http://2130706433','http://0x7f000001','http://127.1','http://[::1]']) assert.throws(() => parsePublicUrl(url));
});

test('R07: DNS with any private address is refused without connecting', async () => {
  let calls = 0;
  await assert.rejects(publicRequest('https://example.org', {}, { lookup: async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }], request: async () => { calls++; } }), /non-public DNS/);
  assert.equal(calls, 0);
});

test('R07: redirects revalidate each hop and prevent rebinding', async () => {
  let requests = 0;
  await assert.rejects(publicRequest('https://example.org', {}, {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    request: async target => { requests++; assert.equal(target.address, '8.8.8.8'); return { status: 302, headers: { location: 'http://127.0.0.1/admin' }, body: Buffer.alloc(0) }; }
  }), /non-public/);
  assert.equal(requests, 1);
  let lookups = 0;
  await assert.rejects(publicRequest('https://example.org', {}, {
    lookup: async () => [{ address: ++lookups === 1 ? '8.8.8.8' : '10.0.0.1', family: 4 }],
    request: async () => ({ status: 302, headers: { location: '/next' }, body: Buffer.alloc(0) })
  }), /non-public/);
});

test('R07: public redirect succeeds with sanitized headers and pinned destination', async () => {
  let calls = 0;
  const result = await publicRequest('https://example.org', { headers: { Cookie: 'secret', Authorization: 'secret', Host: 'internal', 'User-Agent': 'test' } }, {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    request: async (target, opts) => {
      assert.equal(target.address, '8.8.8.8');
      assert.equal(opts.headers.Cookie, undefined);
      assert.equal(opts.headers.Authorization, undefined);
      assert.equal(opts.headers['User-Agent'], 'test');
      return ++calls === 1 ? { status: 302, headers: { location: 'https://public.example/final' } } : { status: 200, headers: {}, body: Buffer.from('ok') };
    }
  });
  assert.equal(calls, 2);
  assert.equal(result.body.toString(), 'ok');
});

test('R07: actual transport lookup uses only the validated IP, preserving TLS hostname', async () => {
  const original = https.request;
  try {
    https.request = (url, options, callback) => {
      assert.equal(url.hostname, 'example.org');
      options.lookup('example.org', {}, (error, address, family) => { assert.equal(error, null); assert.equal(address, '8.8.8.8'); assert.equal(family, 4); });
      options.lookup('example.org', { all: true }, (error, entries) => assert.deepEqual(entries, [{ address: '8.8.8.8', family: 4 }]));
      const req = new EventEmitter();
      req.end = () => { const res = new EventEmitter(); res.statusCode = 200; res.headers = {}; callback(res); res.emit('data', Buffer.from('ok')); res.emit('end'); };
      return req;
    };
    const result = await _internal.requestPinned({ url: new URL('https://example.org'), address: '8.8.8.8', family: 4 }, { method: 'HEAD', headers: {}, maxBytes: 20 });
    assert.equal(result.status, 200);
  } finally { https.request = original; }
});

test('R07: total deadline covers stalled DNS, cancellation and redirect loops', async () => {
  await assert.rejects(publicRequest('https://example.org', { timeoutMs: 10 }, { lookup: () => new Promise(() => {}) }), /timed out/);
  const controller = new AbortController(); controller.abort(new Error('test cancelled'));
  let connected = false;
  await assert.rejects(publicRequest('https://example.org', { signal: controller.signal }, { lookup: async () => [{address:'8.8.8.8',family:4}], request: async () => {connected=true;} }), /cancelled/);
  assert.equal(connected, false);
  await assert.rejects(publicRequest('https://example.org', {}, {lookup: async () => [{address:'8.8.8.8',family:4}], request: async () => ({status:302,headers:{location:'/again'}})}), /Too many redirects/);
});
