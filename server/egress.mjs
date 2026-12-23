// Forward proxy used by the Suwayomi container, which has no route of its own.
// Only public internet addresses are allowed: the home network, this host and
// other containers stay unreachable for third-party extension code.
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import { pipeline } from 'node:stream';

const blocked = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(a, p, 'ipv4');

export const isPublicV4 = (ip) => net.isIPv4(ip) && !blocked.check(ip, 'ipv4');

/** Resolve once and return the address to dial, so a DNS answer cannot change between check and use. */
export async function resolvePublic(host) {
  // IPv4 only: it keeps the address checks small and the containers have no IPv6.
  const list = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, family: 4 });
  if (!list.length || !list.every((r) => isPublicV4(r.address))) {
    throw Object.assign(new Error('blocked address'), { code: 'EBLOCKED' });
  }
  return list[0].address;
}

const PORTS = new Set([80, 443, 8080, 8443]);

const HOP = ['proxy-connection', 'proxy-authorization', 'trailer', 'te', 'upgrade', 'keep-alive'];
const clean = (headers) => { const h = { ...headers }; for (const k of HOP) delete h[k]; return h; };

export function startEgress(port, isEngine, log = console) {
  // The site's own names, so extensions cannot loop back into this server.
  const deny = (process.env.EGRESS_DENY || '').split(',').filter(Boolean);
  let own = { at: 0, ips: new Set() };
  // This server's current public address: it changes, and other names can point at it too.
  const ownAddresses = async () => {
    if (Date.now() - own.at > 300_000) {
      const found = await Promise.allSettled(deny.flatMap((d) => [d, 'www.' + d]).map((n) => dns.lookup(n, { all: true, family: 4 })));
      own = { at: Date.now(), ips: new Set([...own.ips, ...found.flatMap((r) => (r.status === 'fulfilled' ? r.value.map((x) => x.address) : []))]) };
    }
    return own.ips;
  };
  const check = async (name, p) => {
    const host = name.toLowerCase().replace(/\.+$/, '');
    const no = () => { throw Object.assign(new Error('blocked target'), { code: 'EBLOCKED' }); };
    if (!host || !PORTS.has(p) || deny.some((d) => host === d || host.endsWith('.' + d))) no();
    const address = await resolvePublic(host);
    if ((await ownAddresses()).has(address)) no();
    return address;
  };

  const server = http.createServer(async (req, res) => {
    let target;
    try {
      target = new URL(req.url);
      if (target.protocol !== 'http:') throw Object.assign(new Error('bad scheme'), { code: 'EBLOCKED' });
      const p = Number(target.port || 80);
      const address = await check(target.hostname, p);
      const headers = { ...clean(req.headers), host: target.host };
      const up = http.request({ host: address, port: p, method: req.method, path: target.pathname + target.search, headers }, (r) => {
        // A hostile answer (odd status or headers) must not be able to throw out of this callback.
        try { res.writeHead(r.statusCode, clean(r.headers)); } catch { up.destroy(); return res.destroy(); }
        pipeline(r, res, () => {});
      });
      up.setTimeout(60_000, () => up.destroy(new Error('timeout')));
      up.on('error', () => { if (res.headersSent) return res.destroy(); res.writeHead(502); res.end(); });
      pipeline(req, up, () => {});
    } catch (e) {
      if (e.code === 'EBLOCKED') log.warn(`[egress] blocked ${target?.host ?? 'bad request'}`);
      if (!res.headersSent) res.writeHead(e.code === 'EBLOCKED' ? 403 : 502);
      res.end();
    }
  });

  server.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy());
    const m = /^([a-z0-9.-]+):(\d+)$/i.exec(req.url || '');
    try {
      if (!m) throw Object.assign(new Error('bad target'), { code: 'EBLOCKED' });
      const address = await check(m[1].toLowerCase(), Number(m[2]));
      const up = net.connect({ host: address, port: Number(m[2]) }, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      up.setTimeout(120_000, () => up.destroy());
      up.on('error', () => client.destroy());
      up.on('close', () => client.destroy());
      client.on('close', () => up.destroy());
    } catch (e) {
      if (e.code === 'EBLOCKED') log.warn(`[egress] blocked ${String(req.url).slice(0, 120)}`);
      client.end(`HTTP/1.1 ${e.code === 'EBLOCKED' ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`);
    }
  });
  server.on('connection', (s) => { if (!isEngine(s.remoteAddress)) s.destroy(); });
  server.on('clientError', (_e, s) => s.destroy());
  server.listen(port, '0.0.0.0', () => log.info(`[egress] listening on ${port}`));
  return server;
}
