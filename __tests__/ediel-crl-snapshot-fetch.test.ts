// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-10 (LDAP-CDP, signatur mot CA:n som källan namnger). Synthetic CA/CRL only; the fetch port is injected, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCrl, verifyCrlSignature } from '@/lib/ediel/security/crl/derCrl'
import { crlUrlAllowed, fetchVerifiedCrl, type CrlFetchPort, type CrlLdapPort } from '@/lib/ediel/security/crl/crlFetch'
import { refreshCrlSources, crlTransportDecision, type CrlSnapshotStore } from '@/lib/ediel/security/crl/crlRefresh'

let dir: string, edielCaPem: string, edielCrlDer: Buffer, caPem: string, otherCaPem: string, crlPem: string, crlDer: Buffer, foreignCrlPem: string
const openssl = (args: string[]) => execFileSync('openssl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
function makeCa(name: string, subj = `/CN=Synthetic ${name} CA`) {
  const p = (f: string) => join(dir, `${name}-${f}`)
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('ca.key'), '-out', p('ca.pem'), '-days', '30', '-subj', subj, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'])
  writeFileSync(p('index.txt'), ''); writeFileSync(p('crlnumber'), '1000')
  writeFileSync(p('ca.cnf'), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p('index.txt')}\ncertificate=${p('ca.pem')}\nprivate_key=${p('ca.key')}\ncrlnumber=${p('crlnumber')}\ndefault_crl_days=1\ndefault_md=sha256\n`)
  openssl(['ca', '-config', p('ca.cnf'), '-gencrl', '-out', p('crl.pem')])
  openssl(['crl', '-in', p('crl.pem'), '-outform', 'DER', '-out', p('crl.der')])
  return { ca: readFileSync(p('ca.pem'), 'utf8'), crl: readFileSync(p('crl.pem'), 'utf8'), der: readFileSync(p('crl.der')) }
}
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-crl-fetch-'))
  const a = makeCa('a'), b = makeCa('b')
  const e = makeCa('ediel-v3', '/C=SE/O=Expisoft AB/CN=EDIEL CA v3'); edielCaPem = e.ca; edielCrlDer = e.der
  caPem = a.ca; crlPem = a.crl; crlDer = a.der; otherCaPem = b.ca; foreignCrlPem = b.crl
})
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const body = (bytes: Uint8Array, status = 200): CrlFetchPort => async () => new Response(new Uint8Array(bytes), { status })
const url = 'https://crl.synthetic.example.invalid/ca.crl'
const allow = ['crl.synthetic.example.invalid']

describe('DER CRL parsing and CA signature', () => {
  it('parses thisUpdate/nextUpdate and verifies the issuing CA signature in pure JS', () => {
    const crl = parseCrl(crlDer)
    expect(crl.nextUpdate!.getTime()).toBeGreaterThan(crl.thisUpdate.getTime())
    expect(verifyCrlSignature(crl, [caPem])).toBe(true)
    expect(verifyCrlSignature(crl, [otherCaPem])).toBe(false)
  })
  it('rejects a CRL whose signed bytes were altered', () => {
    const crl = parseCrl(crlDer)
    const tampered = Buffer.from(crlDer); tampered[crl.tbsOffset + 20] ^= 0x01
    let ok = false
    try { ok = verifyCrlSignature(parseCrl(tampered), [caPem]) } catch { ok = false }
    expect(ok).toBe(false)
  })
  it('rejects garbage input', () => { expect(() => parseCrl(Buffer.from('not a crl'))).toThrow() })
})

describe('fetchVerifiedCrl', () => {
  const base = { url, allowedHosts: allow, caPems: [] as string[], maxBytes: 1_048_576, timeoutMs: 1000, now: new Date() }
  beforeAll(() => { base.caPems = [caPem]; base.now = parseCrl(crlDer).thisUpdate })
  it('C05 checks validity after retrieval even when a refresh spans the deadline', async () => {
    const end = parseCrl(crlDer).nextUpdate!
    const saved: string[] = [], failures: string[] = []
    const store: CrlSnapshotStore = {
      listSources: async () => [{ sourceId: 'ca', url, caPems: [caPem] }],
      saveSnapshot: async id => { saved.push(id) },
      recordFailure: async (_id, code) => { failures.push(code) },
    }
    vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(end.getTime() - 1)
    try {
      await refreshCrlSources({ store, allowedHosts: allow, fetch: async () => {
        vi.setSystemTime(end)
        return new Response(new Uint8Array(crlDer))
      } })
      expect(saved).toEqual([])
      expect(failures).toEqual(['crl_not_current'])
    } finally { vi.useRealTimers() }
  })

  it('C05 accepts thisUpdate but rejects one millisecond before, nextUpdate and an unknown clock', async () => {
    const { thisUpdate, nextUpdate } = parseCrl(crlDer)
    for (const now of [new Date(thisUpdate.getTime() - 1), nextUpdate!, new Date(NaN)]) {
      expect(await fetchVerifiedCrl({ ...base, now, fetch: body(crlDer) })).toMatchObject({ ok: false, code: 'crl_not_current' })
    }
    expect((await fetchVerifiedCrl({ ...base, now: thisUpdate, fetch: body(crlDer) })).ok).toBe(true)
  })
  it('C04 does not normalize impossible calendar dates in a synthetic list', () => {
    const sample = Buffer.from(crlDer)
    const stamp = parseCrl(sample).thisUpdate.toISOString().replace(/\D/g, '').slice(2, 14) + 'Z'
    const offset = sample.indexOf(stamp)
    expect(offset).toBeGreaterThan(0)
    sample.write('0230', offset + 2, 'ascii')
    expect(() => parseCrl(sample)).toThrow('crl_der_time_invalid')
  })
  it('accepts DER and PEM bodies signed by the CA and returns a PEM snapshot', async () => {
    for (const bytes of [crlDer, Buffer.from(crlPem)]) {
      const r = await fetchVerifiedCrl({ ...base, fetch: body(bytes) })
      expect(r.ok).toBe(true)
      if (r.ok) { expect(r.snapshot.pem).toContain('BEGIN X509 CRL'); expect(r.snapshot.sha256).toMatch(/^[a-f0-9]{64}$/) }
    }
  })
  it('refuses hosts outside the allowlist, non-https, credentials and ports without calling fetch', async () => {
    let called = 0
    const spy: CrlFetchPort = async () => { called++; return new Response(new Uint8Array(crlDer)) }
    for (const u of ['https://evil.example.invalid/ca.crl', 'http://crl.synthetic.example.invalid/ca.crl', 'https://u:p@crl.synthetic.example.invalid/ca.crl', 'https://crl.synthetic.example.invalid:8443/ca.crl', 'not a url'])
      expect(await fetchVerifiedCrl({ ...base, url: u, fetch: spy })).toMatchObject({ ok: false, code: 'crl_host_not_allowed' })
    expect(called).toBe(0)
  })
  it('refuses redirects, non-200 and oversized bodies', async () => {
    expect(await fetchVerifiedCrl({ ...base, fetch: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example.invalid' } }) })).toMatchObject({ ok: false, code: 'crl_http_status' })
    expect(await fetchVerifiedCrl({ ...base, fetch: body(crlDer, 500) })).toMatchObject({ ok: false, code: 'crl_http_status' })
    expect(await fetchVerifiedCrl({ ...base, maxBytes: 64, fetch: body(crlDer) })).toMatchObject({ ok: false, code: 'crl_too_large' })
  })
  it('aborts after the time limit', async () => {
    const hang: CrlFetchPort = (_u, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))
    expect(await fetchVerifiedCrl({ ...base, timeoutMs: 20, fetch: hang })).toMatchObject({ ok: false, code: 'crl_fetch_failed' })
  })
  it('refuses a CRL signed by another CA and a stale CRL', async () => {
    expect(await fetchVerifiedCrl({ ...base, fetch: body(Buffer.from(foreignCrlPem)) })).toMatchObject({ ok: false, code: 'crl_signature_invalid' })
    expect(await fetchVerifiedCrl({ ...base, now: new Date(Date.now() + 3 * 86400_000), fetch: body(crlDer) })).toMatchObject({ ok: false, code: 'crl_not_current' })
  })
})

describe('refreshCrlSources and transport decision', () => {
  function store() {
    const saved: unknown[] = [], alarms: { code: string }[] = []
    const s: CrlSnapshotStore = {
      listSources: async () => [{ sourceId: '00000000-0000-4000-8000-000000000001', url, caPems: [caPem] }],
      saveSnapshot: async (_id, snap) => { saved.push(snap) },
      recordFailure: async (_id, code) => { alarms.push({ code }) },
    }
    return { s, saved, alarms }
  }
  it('stores a new snapshot without any human step', async () => {
    const t = store()
    const r = await refreshCrlSources({ store: t.s, allowedHosts: allow, fetch: body(crlDer), now: new Date() })
    expect(r).toEqual({ refreshed: 1, failed: 0 }); expect(t.saved).toHaveLength(1); expect(t.alarms).toHaveLength(0)
  })
  it('keeps the previous snapshot and writes an alarm when fetching fails', async () => {
    const t = store()
    const r = await refreshCrlSources({ store: t.s, allowedHosts: allow, fetch: body(crlDer, 503), now: new Date() })
    expect(r).toEqual({ refreshed: 0, failed: 1 }); expect(t.saved).toHaveLength(0); expect(t.alarms).toEqual([{ code: 'crl_http_status' }])
  })
  it('stops encrypted sending after the time limit but lets acknowledgements go over TLS (TR-09)', () => {
    const now = new Date('2026-12-08T12:00:00Z')
    const thisUpdate = new Date('2026-12-08T00:00:00Z')
    const fresh = { thisUpdate, nextUpdate: new Date('2026-12-09T00:00:00Z') }, expired = { thisUpdate, nextUpdate: new Date('2026-12-08T11:00:00Z') }
    expect(crlTransportDecision({ snapshot: fresh, now, family: 'PRODAT' })).toEqual({ action: 'encrypt' })
    expect(crlTransportDecision({ snapshot: expired, now, family: 'PRODAT' })).toEqual({ action: 'hold', code: 'crl_stale_encrypted_send_stopped' })
    expect(crlTransportDecision({ snapshot: null, now, family: 'PRODAT' })).toEqual({ action: 'hold', code: 'crl_missing_encrypted_send_stopped' })
    for (const family of ['CONTRL', 'APERAK', 'UTILTS_ERR'])
      expect(crlTransportDecision({ snapshot: expired, now, family })).toEqual({ action: 'tls_acknowledgement' })
    expect(crlTransportDecision({ snapshot: expired, now, family: 'UTILTS', messageCode: 'ERR' })).toEqual({ action: 'tls_acknowledgement' })
    expect(crlTransportDecision({ snapshot: expired, now, family: 'UTILTS', messageCode: 'E66' })).toEqual({ action: 'hold', code: 'crl_stale_encrypted_send_stopped' })
    expect(crlTransportDecision({ snapshot: expired, now, family: 'UTILTS-ERR' })).toEqual({ action: 'hold', code: 'crl_stale_encrypted_send_stopped' })
  })
})

const ldapUrl = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
const ldapAllow = ['sodir01.expisoft.se']
const ldapStub = (values: () => Buffer[]) => {
  const calls: Parameters<CrlLdapPort>[0][] = []
  const port: CrlLdapPort = async q => { calls.push(q); return values() }
  return { port, calls }
}
const neverFetch: CrlFetchPort = async () => { throw new Error('https fetch must not be used for ldap') }

describe('CDP URL validation (https and ldap)', () => {
  it('accepts allowlisted https hosts and the ldap host name exactly', () => {
    expect(crlUrlAllowed(url, allow)).toBe(true)
    expect(crlUrlAllowed(ldapUrl, ldapAllow)).toBe(true)
    expect(crlUrlAllowed('ldap://SODIR01.expisoft.se:389/cn=EDIEL CA v2,o=Steria AB,c=SE?certificateRevocationList;binary?', [' Sodir01.Expisoft.se '])).toBe(true)
  })
  it('refuses wrong attribute, userinfo, unlisted port, ldaps/other scheme, wrong host and host-only ldap entries', () => {
    for (const [u, hosts] of [
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?userCertificate;binary?', ldapAllow],
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList?', ldapAllow],
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,c=SE?certificateRevocationList;binary?base', ldapAllow],
      ['ldap://anon@sodir01.expisoft.se:389/cn=EDIEL CA v3,c=SE?certificateRevocationList;binary?', ldapAllow],
      ['ldap://sodir01.expisoft.se:3389/cn=EDIEL CA v3,c=SE?certificateRevocationList;binary?', ldapAllow],
      ['ldap://sodir01.expisoft.se/cn=EDIEL CA v3,c=SE?certificateRevocationList;binary?', ldapAllow],
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?', ['sodir01.expisoft.se:389']],
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?', ['expisoft.se']],
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?', ['sodir01.expisoft.se.evil.invalid']],
      ['ldap://sodir01.expisoft.se:389/cn=Other CA,o=Other AB,c=SE?certificateRevocationList;binary?', ldapAllow],
      ['ldaps://sodir01.expisoft.se:636/cn=EDIEL CA v3,c=SE?certificateRevocationList;binary?', ['sodir01.expisoft.se:636']],
      ['ftp://sodir01.expisoft.se:389/ca.crl', ldapAllow],
      ['ldap://evil.example.invalid:389/cn=EDIEL CA v3,c=SE?certificateRevocationList;binary?', ldapAllow],
      ['ldap://sodir01.expisoft.se:389/cn=EDIEL\nCA,c=SE?certificateRevocationList;binary?', ldapAllow],
      ['https://sodir01.expisoft.se:389/ca.crl', ldapAllow],
    ] as const) expect(crlUrlAllowed(u, hosts)).toBe(false)
  })
})

describe('fetchVerifiedCrl over LDAP', () => {
  const base = { url: ldapUrl, allowedHosts: ldapAllow, caPems: [] as string[], fetch: neverFetch, maxBytes: 1_048_576, timeoutMs: 1000, now: new Date() }
  beforeAll(() => { base.caPems = [edielCaPem, caPem]; base.now = parseCrl(edielCrlDer).thisUpdate })
  it('binds anonymously via the port, searches the exact DN for the binary CRL attribute and stores the verified snapshot', async () => {
    const s = ldapStub(() => [edielCrlDer])
    const r = await fetchVerifiedCrl({ ...base, ldap: s.port })
    expect(r.ok).toBe(true)
    if (r.ok) { expect(r.snapshot.pem).toContain('BEGIN X509 CRL'); expect(r.snapshot.sourceUrl).toBe(ldapUrl) }
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0]).toMatchObject({ host: 'sodir01.expisoft.se', port: 389, dn: 'cn=EDIEL CA v3,o=Expisoft AB,c=SE', attribute: 'certificateRevocationList;binary', timeoutMs: 1000 })
  })
  it('verifies the signature only against the CA named by the LDAP CDP, not any CA of the edition', async () => {
    // crlDer is validly signed by caPem, which is in the edition but is not EDIEL CA v3.
    expect(await fetchVerifiedCrl({ ...base, ldap: ldapStub(() => [crlDer]).port })).toMatchObject({ ok: false, code: 'crl_signature_invalid' })
    const s = ldapStub(() => [edielCrlDer])
    expect(await fetchVerifiedCrl({ ...base, caPems: [caPem], ldap: s.port })).toMatchObject({ ok: false, code: 'crl_ca_not_bound' })
    expect(s.calls).toHaveLength(0)
  })
  it('never contacts LDAP for a refused URL', async () => {
    const s = ldapStub(() => [edielCrlDer])
    expect(await fetchVerifiedCrl({ ...base, allowedHosts: ['sodir01.expisoft.se:389'], ldap: s.port })).toMatchObject({ ok: false, code: 'crl_host_not_allowed' })
    expect(s.calls).toHaveLength(0)
  })
  it('applies the same size cap, time limit, signature and freshness checks as https', async () => {
    expect(await fetchVerifiedCrl({ ...base, maxBytes: 64, ldap: ldapStub(() => [edielCrlDer]).port })).toMatchObject({ ok: false, code: 'crl_too_large' })
    expect(await fetchVerifiedCrl({ ...base, timeoutMs: 20, ldap: () => new Promise(() => undefined) })).toMatchObject({ ok: false, code: 'crl_fetch_failed' })
    expect(await fetchVerifiedCrl({ ...base, ldap: ldapStub(() => [Buffer.from(foreignCrlPem)]).port })).toMatchObject({ ok: false, code: 'crl_signature_invalid' })
    expect(await fetchVerifiedCrl({ ...base, now: new Date(Date.now() + 3 * 86400_000), ldap: ldapStub(() => [edielCrlDer]).port })).toMatchObject({ ok: false, code: 'crl_not_current' })
    expect(await fetchVerifiedCrl({ ...base, ldap: ldapStub(() => [Buffer.from('junk')]).port })).toMatchObject({ ok: false, code: 'crl_parse_failed' })
  })
  it('fails closed on a missing, ambiguous or failing directory entry', async () => {
    expect(await fetchVerifiedCrl({ ...base, ldap: ldapStub(() => []).port })).toMatchObject({ ok: false, code: 'crl_fetch_failed' })
    expect(await fetchVerifiedCrl({ ...base, ldap: ldapStub(() => [edielCrlDer, edielCrlDer]).port })).toMatchObject({ ok: false, code: 'crl_fetch_failed' })
    expect(await fetchVerifiedCrl({ ...base, ldap: async () => { throw new Error('ECONNREFUSED') } })).toMatchObject({ ok: false, code: 'crl_fetch_failed' })
  })
})

describe('refreshCrlSources over LDAP', () => {
  const source = { sourceId: '00000000-0000-4000-8000-000000000002', url: ldapUrl, caPems: [] as string[] }
  beforeAll(() => { source.caPems = [edielCaPem, caPem] })
  function store() {
    const saved: unknown[] = [], alarms: string[] = []
    const s: CrlSnapshotStore = { listSources: async () => [source], saveSnapshot: async (_id, snap) => { saved.push(snap) }, recordFailure: async (_id, code) => { alarms.push(code) } }
    return { s, saved, alarms }
  }
  it('stores the LDAP snapshot through the same path as https', async () => {
    const t = store()
    expect(await refreshCrlSources({ store: t.s, allowedHosts: ldapAllow, fetch: neverFetch, ldap: ldapStub(() => [edielCrlDer]).port, now: new Date() })).toEqual({ refreshed: 1, failed: 0 })
    expect(t.saved).toHaveLength(1); expect(t.alarms).toEqual([])
  })
  it('keeps the previous CRL and raises an alarm when LDAP fails, like https', async () => {
    const t = store()
    expect(await refreshCrlSources({ store: t.s, allowedHosts: ldapAllow, fetch: neverFetch, ldap: async () => { throw new Error('down') }, now: new Date() })).toEqual({ refreshed: 0, failed: 1 })
    expect(t.saved).toEqual([]); expect(t.alarms).toEqual(['crl_fetch_failed'])
  })
})
