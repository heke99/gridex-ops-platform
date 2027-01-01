'use server'
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { decideTrustEdition, proposeTrustEdition } from '@/lib/ediel/security/trustAdmin'

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const lines = (form: FormData, key: string) => text(form, key).split(/\r?\n/).map(v => v.trim()).filter(Boolean)
const pems = (form: FormData, key: string, label: string) =>
  text(form, key).match(new RegExp(`-----BEGIN ${label}-----[\\s\\S]+?-----END ${label}-----`, 'g')) ?? []

async function actor() {
  const guard = await requireAdminActionAccess({ allOf: ['communication.write'] })
  if (!guard.isPlatformAdmin) throw new Error('Endast plattformens superadmin får hantera certifikat.')
  if (!guard.companyId) throw new Error('Välj ett bolag där du har behörighet att hantera kommunikation.')
  return guard as typeof guard & { companyId: string }
}

export async function proposeTrustEditionAction(form: FormData) {
  const guard = await actor()
  const file = form.get('originalRegister')
  if (!(file instanceof File) || file.size === 0) throw new Error('Originalregistret måste bifogas.')
  await proposeTrustEdition({
    companyId: guard.companyId, actorUserId: guard.userId, originalRegister: new Uint8Array(await file.arrayBuffer()),
    proposal: {
      environment: text(form, 'environment') as 'test' | 'production', receiverEdielId: text(form, 'receiverEdielId'), registerVersion: text(form, 'registerVersion'),
      originalReference: text(form, 'originalReference'), legalAuthorityReference: text(form, 'legalAuthorityReference'),
      processAuthorityReference: text(form, 'processAuthorityReference'), ownerRegisterReference: text(form, 'ownerRegisterReference'),
      validFrom: text(form, 'validFrom'), validTo: text(form, 'validTo'),
      recipientFingerprints: lines(form, 'recipientFingerprints').map(v => v.replaceAll(':', '').toLowerCase()),
      anchors: pems(form, 'anchors', 'CERTIFICATE'), intermediates: pems(form, 'intermediates', 'CERTIFICATE'), crls: pems(form, 'crls', 'X509 CRL'),
      crlDistributionPoints: lines(form, 'crlDistributionPoints'),
    },
  })
  revalidatePath('/admin/ediel/certificate-trust')
}

export async function decideTrustEditionAction(form: FormData) {
  const guard = await actor()
  const decision = text(form, 'decision') === 'approve' ? 'approve' : 'reject'
  await decideTrustEdition({ actorUserId: guard.userId, proposalId: text(form, 'proposalId'), decision })
  revalidatePath('/admin/ediel/certificate-trust')
}
