// Lokala mottagare som ber om en slumpad port på 127.0.0.1 får i stället en port som spärren tillåter (3002–3010). Laddas med NODE_OPTIONS=--require.
const net = require('node:net'), l = net.Server.prototype.listen; let n = 0
net.Server.prototype.listen = function (...a) { const p = 3002 + (n++ % 9); if (a[0] === 0 && a[1] === '127.0.0.1') a[0] = p; else if (a[0] && a[0].port === 0 && a[0].host === '127.0.0.1') a[0] = { ...a[0], port: p }; else n--; return l.apply(this, a) }
