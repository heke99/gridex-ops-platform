'use server'

import { revalidatePath } from 'next/cache'
import { changeRecipientAddress, type AddressChange, type AddressChangeResult } from '@/lib/ediel/security/recipientAddressChange'

export type AddressState = { ok: boolean; message: string } | null
const messages: Record<AddressChangeResult, string> = {
  changed: 'Certifikatet för den nya adressen är hämtat. Kör nu certifikatkontrollen och godkänn sedan nätägaren på nytt. Inget skickas förrän det är gjort.',
  no_directory_answer: 'Katalogen har inget certifikat för den nya adressen. Inget har ändrats. Be nätägaren ordna ett certifikat för adressen och prova igen senare.',
  unusable_set: 'Katalogens certifikat stämmer inte med den nya adressen. Inget har ändrats. Fråga nätägaren vilket certifikat som gäller.',
  not_changed: 'Certifikatet byttes inte. Uppgifterna kan ha ändrats eller katalogen svarar inte. Ladda om sidan och prova igen.',
}

/** Superadministratören prövas i changeRecipientAddress och igen i databasen. */
export async function changeAddressAction(_previous: AddressState, input: AddressChange): Promise<AddressState> {
  let result: AddressChangeResult = 'not_changed'
  try { result = await changeRecipientAddress({ receiverEdielId: input?.receiverEdielId, key: input?.key }) } catch { /* samma besked */ }
  if (result === 'changed') revalidatePath('/admin/ediel/certificate-trust/platform/recipients')
  return { ok: result === 'changed', message: messages[result] }
}
