// Egen påhittad mejlserver som svarar fel på bestämda sätt. Används bara lokalt.
import { createServer } from 'node:tls'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
export type Satt = 'rcpt450' | 'rcpt550' | 'tyst_efter_data' | 'data451'
export async function trasigPost(satt: Satt, port = 3005) {
  const d = dirname(process.env.NODE_EXTRA_CA_CERTS!), mottagna: string[] = []
  const s = createServer({ key: readFileSync(d + '/server.key'), cert: readFileSync(d + '/server.pem') }, c => {
    let data = false, buf = ''; c.on('error', () => undefined); c.write('220 prov ESMTP\r\n')
    c.on('data', x => { buf += x.toString('latin1')
      for (;;) { if (data) { const i = buf.indexOf('\r\n.\r\n'); if (i < 0) return; mottagna.push(buf.slice(0, i)); buf = buf.slice(i + 5); data = false
        if (satt === 'tyst_efter_data') { c.destroy(); return } c.write(satt === 'data451' ? '451 4.3.0 forsok senare\r\n' : '250 ok\r\n'); continue }
      const i = buf.indexOf('\r\n'); if (i < 0) return; const rad = buf.slice(0, i).toUpperCase(); buf = buf.slice(i + 2)
      if (rad.startsWith('EHLO')) c.write('250-prov\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n')
      else if (rad.startsWith('AUTH')) c.write('235 ok\r\n')
      else if (rad.startsWith('RCPT') && satt === 'rcpt450') c.write('450 4.2.1 brevladan upptagen\r\n')
      else if (rad.startsWith('RCPT') && satt === 'rcpt550') c.write('550 5.1.1 okand mottagare\r\n')
      else if (rad.startsWith('DATA')) { data = true; c.write('354 skriv\r\n') }
      else if (rad.startsWith('QUIT')) { c.write('221 hej\r\n'); c.end(); return } else c.write('250 ok\r\n') } }) })
  await new Promise<void>(r => s.listen(port, '127.0.0.1', r))
  return { mottagna, stang: () => new Promise<void>(r => { s.close(() => r()) }) }
}
