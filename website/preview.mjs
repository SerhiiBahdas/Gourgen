import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const port = Number(process.argv[2] ?? 4879);
const types = {html:'text/html; charset=utf-8', css:'text/css', js:'text/javascript', svg:'image/svg+xml', webp:'image/webp', mp4:'video/mp4', vtt:'text/vtt', zip:'application/zip', gz:'application/gzip'};
const routes = /^\/(?:(?:index|uk)\.html|style\.css|studio\.js|(?:images|local-media)\/[\w-][\w.-]*)$/;
createServer(async (req, res) => {
  try {
    const route = new URL(req.url, 'http://localhost').pathname;
    const path = route === '/' ? '/index.html' : route;
    if (!routes.test(path) || !['GET','HEAD'].includes(req.method)) {
      res.writeHead(404).end(); return;
    }
    const file = fileURLToPath(new URL('.' + path, import.meta.url));
    const info = await stat(file);
    if (!info.isFile()) { res.writeHead(404).end(); return; }
    const size = info.size;
    let start = 0, end = size - 1;
    const partial = req.headers.range;
    if (partial) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(partial);
      if (range && (range[1] || range[2])) {
        start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        end = range[1] && range[2] ? Math.min(size-1, Number(range[2])) : size-1;
      } else start = size;
      if (start >= size || end < start) { res.writeHead(416, {'Content-Range':'bytes */'+size}).end(); return; }
      res.setHeader('Content-Range', 'bytes '+start+'-'+end+'/'+size);
    }
    res.writeHead(partial ? 206 : 200, {'Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Type':types[path.split('.').pop()] || 'application/octet-stream'});
    if (req.method === 'HEAD') res.end();
    else await pipeline(createReadStream(file,{start,end}),res);
  } catch { if (!res.headersSent) res.writeHead(404).end(); else res.destroy(); }
}).listen(port,'127.0.0.1',()=>console.log('Local preview: http://127.0.0.1:'+port+'/'));
