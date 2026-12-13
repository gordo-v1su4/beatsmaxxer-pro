import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import selects from '../src/lib/studio/selects.json';

function localRequest({ socket, headers }: IncomingMessage) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress ?? '')) return false;
  if (Object.keys(headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-'))) return false;
  const host = headers.host ?? '';
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return false;
  const site = headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return !headers.origin || headers.origin === 'http://' + host || headers.origin === 'https://' + host;
}

// Local, opt-in proof bundle. Never serve the recordings directory or list it.
export function redlineSelects(folder: string) {
  const root = path.join(folder, '.artifacts/music-video/prepared');
  const files = new Map(selects.map(item => ['/redline-selects/' + item.name, item]));
  const available = selects.every(asset => {
    const file = statSync(path.join(root, asset.name), { throwIfNoEntry: false });
    return file?.isFile() && file.size === asset.size;
  });
  return (server: Pick<ViteDevServer, 'middlewares'>) => {
    server.middlewares.use((req, res, next) => {
      const url = req.url?.split('?')[0] ?? '';
      if (!url.startsWith('/redline-selects/')) return next();
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      const reject = () => {
        res.statusCode = 404;
        res.end();
      };
      if (!localRequest(req) || !['GET', 'HEAD'].includes(req.method ?? '')) return reject();
      if (url === '/redline-selects/available') {
        res.setHeader('Content-Type', 'application/json');
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(available));
        return;
      }
      const asset = files.get(url);
      if (!asset || !available) return reject();
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', asset.size);
      if (req.method === 'HEAD') return void res.end();
      const stream = createReadStream(path.join(root, asset.name));
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    });
  };
}
