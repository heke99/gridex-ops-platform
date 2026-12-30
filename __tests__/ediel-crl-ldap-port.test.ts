// masterplan: TR-09, AT-TR-09
// A-CRL-HAMTNING, M-10. Exercise the LDAP adapter without opening a socket.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ldaptsCrlPort } from '@/lib/ediel/security/crl/crlFetch'

const client = vi.hoisted(() => ({
  open: vi.fn(), bind: vi.fn(), search: vi.fn(), unbind: vi.fn(),
}))
vi.mock('ldapts', () => ({
  Client: class {
    constructor(options: unknown) { client.open(options) }
    bind = client.bind
    search = client.search
    unbind = client.unbind
  },
}))

const name = 'certificateRevocationList'
const binary = 'certificateRevocationList;binary'
const bytes = Buffer.from([0x30, 0x82, 0x00, 0xff])
const host = 'directory.example.invalid'
const dn = 'cn=EDIEL CA v3,o=Expisoft AB,c=SE'
const read = (signal = new AbortController().signal) =>
  ldaptsCrlPort({ host, port: 389, dn, attribute: binary, timeoutMs: 1250, signal })

beforeEach(() => {
  vi.resetAllMocks()
  client.unbind.mockResolvedValue(undefined)
})

describe('public CRL base search', () => {
  it('uses the exact DN anonymously and requests both forms in binary on the same connection', async () => {
    client.search.mockResolvedValue({ searchEntries: [{ dn, certificaterevocationlist: bytes, [binary]: [] }] })
    expect(await read()).toEqual([bytes])
    expect(client.open).toHaveBeenCalledExactlyOnceWith({ url: 'ldap://' + host + ':389', timeout: 1250, connectTimeout: 1250 })
    expect(client.bind).not.toHaveBeenCalled()
    expect(client.search).toHaveBeenCalledExactlyOnceWith(dn, {
      scope: 'base', filter: '(objectClass=*)', sizeLimit: 1, attributes: [binary, name],
      explicitBufferAttributes: [binary, name, binary.toLowerCase(), name.toLowerCase()],
    })
    expect(client.unbind).toHaveBeenCalledOnce()
  })

  it('accepts a single raw value with or without the option and irrespective of key case', async () => {
    for (const key of [name, binary, name.toUpperCase(), binary.toLowerCase(), 'CertificateRevocationList;Binary']) {
      client.search.mockResolvedValueOnce({ searchEntries: [{ dn, [key]: [bytes] }] })
      expect(await read()).toEqual([bytes])
    }
  })

  it('refuses missing, ambiguous, empty, mixed or non-binary data even across different names', async () => {
    for (const searchEntries of [
      [], [{ dn }], [{ [binary]: [] }], [{ [name]: Buffer.alloc(0) }],
      [{ [name]: bytes }, { [name]: bytes }], [{ [binary]: [bytes, bytes] }],
      [{ [name]: bytes, [binary]: bytes }], [{ [binary]: bytes, [binary.toLowerCase()]: bytes }],
      [{ [name]: bytes, [name.toUpperCase()]: [bytes] }], [{ [binary]: [bytes, 'text'] }],
      [{ [binary]: bytes, [name]: 'not raw' }], [{ [name]: bytes.toString('base64') }],
      [{ [name + ';other']: bytes }], [{ userCertificate: bytes }],
    ]) {
      client.search.mockResolvedValueOnce({ searchEntries })
      expect(await read()).toEqual([])
    }
  })

  it('closes on a failed search and removes the abort handler', async () => {
    const controller = new AbortController()
    client.search.mockRejectedValueOnce(Error('search refused'))
    await expect(read(controller.signal)).rejects.toThrow('search refused')
    controller.abort()
    expect(client.unbind).toHaveBeenCalledOnce()
    expect(client.bind).not.toHaveBeenCalled()
  })
})
