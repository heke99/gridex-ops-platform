// Ett openssl som hänger får inte hålla kvar ett utskick. Anropet avbryts och den inbyggda krypteringen tar över.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import forge from 'node-forge'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

let work: string, pem: string, key: string
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'openssl-timeout-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'), '-days', '2', '-subj', '/CN=Prov'], { stdio: 'pipe' })
  pem = readFileSync(join(work, 'cert.pem'), 'utf8'); key = readFileSync(join(work, 'key.pem'), 'utf8')
  // Svarar på version men blir aldrig klar med något annat.
  writeFileSync(join(work, 'openssl'), '#!/bin/sh\n[ "$1" = version ] && { echo "OpenSSL 3.0.0 prov"; exit 0; }\nexec /bin/sleep 60\n')
  chmodSync(join(work, 'openssl'), 0o755)
  vi.stubEnv('PATH', work)
})
afterAll(() => { vi.unstubAllEnvs(); rmSync(work, { recursive: true, force: true }) })

const open = (der: Buffer) => {
  const message = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(der.toString('binary'))) as forge.pkcs7.PkcsEnvelopedData
  message.decrypt(message.recipients[0], forge.pki.privateKeyFromPem(key))
  return String((message.content as forge.util.ByteStringBuffer).getBytes())
}

it('kryptering och kontroll blir klara trots att openssl hänger', async () => {
  const { encryptSmimeEnvelopedData, inspectCmsRecipientInfo } = await import('@/lib/ediel/transport/index.part-1')
  const { createSmimeEncryptedPayloadReference } = await import('@/lib/ediel/transport/smime')
  const [der, reference] = await Promise.all([
    encryptSmimeEnvelopedData({ innerMime: Buffer.from('Provtext'), recipientCertificatePem: pem }),
    createSmimeEncryptedPayloadReference({ rawEdifact: "UNB+UNOC:3+1+2'", publicCertificatePem: pem }),
  ])
  expect(open(der)).toBe('Provtext')
  expect(reference.encryptedPayloadLength).toBeGreaterThan(0)
  expect((await inspectCmsRecipientInfo({ encryptedDer: der, expectedSerialNumber: new X509Certificate(pem).serialNumber })).expectedReceiverPresent).toBe(true)
  await expect(inspectCmsRecipientInfo({ encryptedDer: der, expectedSerialNumber: '01' })).rejects.toThrow('kunde inte verifieras')
}, 55_000)
