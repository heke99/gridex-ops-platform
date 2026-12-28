import { X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { parsePublicCertificate } from './certificateCdp'
import { importP12Certificate, type ImportedP12CertificateMetadata } from '@/lib/ediel/security/importP12Certificate'

export type EnvP12ValidationResult = ImportedP12CertificateMetadata & {
  p12SecretReference: string
  passwordSecretReference: string
  privateKeyPresent: boolean
  validatedAt: string
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function envNameFromReference(reference: string, label: string): string {
  const trimmed = reference.trim()
  if (!trimmed.startsWith('env:')) {
    throw new Error(`${label} måste börja med env:.`)
  }
  const envName = trimmed.slice(4).trim()
  if (!/^[A-Z_][A-Z0-9_]*$/.test(envName) || envName.startsWith('NEXT_PUBLIC_')) {
    throw new Error(`${label} har ogiltigt env-namn.`)
  }
  return envName
}

function readEnvReference(reference: string, label: string): string {
  const envName = envNameFromReference(reference, label)
  const value = process.env[envName]
  if (!value) {
    throw new Error(`${label} pekar på en miljövariabel som saknas.`)
  }
  return value
}

function base64ToBuffer(value: string): Buffer {
  const compact = value
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
  const buffer = Buffer.from(compact, 'base64')
  if (buffer.length === 0) throw new Error('P12-env innehåller ingen base64-data.')
  return buffer
}

export async function validateP12FromEnvReferences(input: {
  p12SecretReference: string
  passwordSecretReference: string
  displayName?: string | null
  mailboxEmail?: string | null
}): Promise<EnvP12ValidationResult> {
  const p12Base64 = readEnvReference(input.p12SecretReference, 'P12 secret reference')
  const password = readEnvReference(input.passwordSecretReference, 'Password secret reference')
  const metadata = await importP12Certificate({
    p12Bytes: base64ToBuffer(p12Base64),
    password,
    displayName: input.displayName,
  })

  const mailbox = clean(input.mailboxEmail)
  if (mailbox) {
    // TR-17. Check the transport mailbox, which can belong to the agent.
    const pem = metadata.publicCertificatePem
    if (!pem || mailbox.includes('\0') || !/^[^\s@<>]+@[^\s@<>]+$/.test(mailbox)) {
      throw new Error('P12-certifikatet gäller inte för den angivna brevlådan.')
    }
    const leaf = forge.pki.certificateFromPem(pem)
    const x509 = new X509Certificate(pem)
    // The Ediel system certificate is the RSA 2048 leaf. A longer CA key
    // in the PKCS#12 chain is not itself a transport identity (TR-17).
    if (leaf.version !== 2 || x509.publicKey.asymmetricKeyType !== 'rsa'
      || x509.publicKey.asymmetricKeyDetails?.modulusLength !== 2048) {
      throw new Error('Välj ett systemcertifikat enligt X.509 v3 med en RSA-nyckel på 2048 bitar.')
    }
    const san = leaf.getExtension('subjectAltName') as { altNames?: { type: number; value?: string }[] } | null
    // Mailbox addresses in Gridex are lowercased. Compare only actual mail
    // attributes, including aliases, never an address embedded in free text.
    const emails = [
      ...leaf.subject.attributes.filter(attr => attr.name === 'emailAddress').map(attr => attr.value),
      ...(san?.altNames ?? []).filter(attr => attr.type === 1).map(attr => attr.value),
    ]
    if (!x509.checkEmail(mailbox, { subject: 'always' }) &&
        !emails.some(email => typeof email === 'string' && email.toLowerCase() === mailbox.toLowerCase())) {
      throw new Error('P12-certifikatet gäller inte för den angivna brevlådan.')
    }
    const profile = parsePublicCertificate(pem)
    if (profile.isCa || profile.validity === 'not_yet_valid' || profile.validity === 'expired') {
      throw new Error('Välj ett personligt eller organisatoriskt certifikat som är giltigt idag.')
    }
    const extensions = leaf.extensions as { critical?: boolean; name?: string }[]
    const usages = extensions.filter(ext => ext.name === 'keyUsage')
    if (usages.length !== 1 || !usages[0].critical || profile.keyUsage.length !== 2
      || !profile.keyUsage.includes('digitalSignature') || !profile.keyUsage.includes('keyEncipherment')
      || (profile.extendedKeyUsage.length && !profile.extendedKeyUsage.includes('emailProtection'))) {
      throw new Error('Certifikatet måste medge signering och nyckelkryptering för e-post.')
    }
    const known = ['basicConstraints', 'keyUsage', 'extKeyUsage', 'subjectAltName']
    if (extensions.some(ext => ext.critical && !known.includes(ext.name ?? ''))) {
      throw new Error('Certifikatet innehåller ett kritiskt tillägg som inte stöds.')
    }
  }

  return {
    ...metadata,
    p12SecretReference: input.p12SecretReference,
    passwordSecretReference: input.passwordSecretReference,
    privateKeyPresent: Boolean(metadata.privateKeySecretReference),
    validatedAt: new Date().toISOString(),
  }
}
