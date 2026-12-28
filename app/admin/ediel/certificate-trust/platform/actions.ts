'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { decidePlatformTrust, proposePlatformTrust } from '@/lib/ediel/security/platformTrustAdmin'

export type PublicationState = { error?: string; notice?: string }

function message(error: unknown) {
  const key = error && typeof error === 'object' && 'message' in error ? error.message : ''
  switch (key) {
    case 'platform_trust_register_required':
    case 'platform_trust_public_material_required':
    case 'ediel_certificate_trust_public_originals_invalid':
      return 'Kontrollera originalregistret och de offentliga intygen. Privata nycklar och lösenord får aldrig laddas upp här.'
    case 'platform_trust_review_original_required':
      return 'Kontrollera att originalet är samma fil som i förslaget och att du bekräftat granskningen.'
    case 'ediel_certificate_trust_authority_versions_overlap':
      return 'Versionen används redan eller giltighetstiden överlappar ett annat godkännande.'
    case 'platform_trust_leaf_invalid':
    case 'platform_trust_issuer_invalid':
      return 'Kontrollera certifikat, mottagaradress, giltighet, utfärdare och spärrlistor mot källan.'
    case 'ediel_platform_recipient_unverified':
      return 'Kontrollera nätägarens verifierade elvägar och samtliga aktuella offentliga mottagarcertifikat.'
    case 'ediel_certificate_trust_proposal_not_open':
    case 'platform_trust_review_changed':
    case 'ediel_certificate_trust_four_eyes_required':
      return 'Ladda om förslaget. En annan superadmin än den som lämnade förslaget måste granska och besluta.'
    default:
      return 'Kunde inte bekräfta resultatet. Kontrollera uppgifter, behörighet och aktuella beslut innan du försöker igen.'
  }
}

export async function publishRecipientAction(_state: PublicationState, form: FormData): Promise<PublicationState> {
  const { userId } = await requirePlatformAdminActionAccess()
  const decision = form.get('decision')
  try {
    if (decision === 'propose') await proposePlatformTrust(userId, form)
    else await decidePlatformTrust(userId, form)
  } catch (error) { return { error: message(error) } }
  revalidatePath('/admin/ediel/certificate-trust/platform')
  return { notice: decision === 'propose' ? 'Förslaget är sparat för oberoende granskning.'
    : decision === 'approve' ? 'Godkännandet är registrerat. Varje väg kontrolleras även vid användning.' : 'Förslaget har avslagits.' }
}
