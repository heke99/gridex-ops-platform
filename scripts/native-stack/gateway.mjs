// Loopback gateway 127.0.0.1:54321: /rest/v1 -> PostgREST 54320, /auth/v1 -> GoTrue 9999, /storage/v1 -> storage-api 5000; all else 404.
import http from 'node:http'
const routes = [['/rest/v1', 54320], ['/auth/v1', 9999], ['/storage/v1', 5000]]
http.createServer((req, res) => {
  const u = req.url ?? ''
  const r = routes.find(([p]) => u === p || u.startsWith(p + '/') || u.startsWith(p + '?'))
  if (!r) { res.writeHead(404, {'content-type':'application/json'}); res.end('{"error":"outside_gateway"}'); return }
  const path = u.slice(r[0].length) || '/'
  const up = http.request({ host: '127.0.0.1', port: r[1], method: req.method, path, headers: req.headers }, x => { res.writeHead(x.statusCode ?? 502, x.headers); x.pipe(res) })
  up.on('error', () => { res.writeHead(502); res.end() })
  req.pipe(up)
}).listen(54321, '127.0.0.1')
