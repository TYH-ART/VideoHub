import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';
import { createServer, request } from 'node:http';
import { networkInterfaces } from 'node:os';

const address = networkInterfaces().en0?.find(
  (net) => net.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address),
);
if (!address) throw Error('请连接受信任的家庭 Wi-Fi 后重试。');
const port = 18476;
const host = address.address + ':' + port;
const local = '127.0.0.1:18475';
const origin = 'http://' + host;
const key = randomBytes(24).toString('hex');
const pass = randomBytes(24).toString('hex');
const entry = '/pair/' + key;
let paired = false;
const network = (ip) =>
  ip
    .split('.')
    .map((part, i) => Number(part) & Number(address.netmask.split('.')[i]))
    .join('.');
const server = createServer((req, res) => {
  const deny = () => res.writeHead(403).end();
  const { headers, url, method } = req;
  if (headers.host !== host || network(req.socket.remoteAddress) !== network(address.address) || !/^\/(?!\/)/.test(url))
    return deny();
  if (headers.origin && headers.origin !== origin) return deny();
  if (!paired && method === 'GET' && url === entry) {
    paired = true;
    res
      .writeHead(303, {
        'Set-Cookie': 'vh_pair=' + pass + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=7200',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        Location: '/home',
      })
      .end();
    return;
  }
  if (url.startsWith("/pair/")) return deny();
  const cookies = (headers.cookie ?? '').split(/;\s*/);
  if (!cookies.includes('vh_pair=' + pass)) return deny();
  if (!['GET', 'HEAD'].includes(method) && headers.origin !== origin) return deny();
  const forward = { ...headers, host: local, cookie: cookies.filter((c) => !c.startsWith('vh_pair=')).join('; ') };
  for (const field of Object.keys(forward))
    if (field.startsWith('x-forwarded-') || ['forwarded', 'connection', 'upgrade', 'referer'].includes(field))
      delete forward[field];
  if (headers.origin) forward.origin = 'http://' + local;
  const proxy = request({ hostname: '127.0.0.1', port: 18475, path: url, method, headers: forward }, (up) => {
    const response = { ...up.headers };
    if (response.location?.startsWith('http://' + local + '/'))
      response.location = response.location.replace('http://' + local, origin);
    res.writeHead(up.statusCode, response);
    up.pipe(res);
    up.on('error', () => res.destroy());
  });
  proxy.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end('VideoHub offline');
  });
  res.on('close', () => proxy.destroy());
  req.pipe(proxy);
});
server.listen(port, address.address, async () => {
  console.log(
    '仅适合可信家庭 Wi-Fi（HTTP）。手机扫码后使用 VideoHub 账号登录。二维码限用一次。按 Ctrl+C 停止，两小时后自动关闭。',
  );
  console.log(await QRCode.toString(origin + entry, { type: 'terminal', small: true }));
  console.log(origin + entry);
  setTimeout(() => {
    server.close();
    server.closeAllConnections();
  }, 7200000);
});
