'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { planGridOwnerAddress, readGridOwnerAddresses, undoGridOwnerAddress, type GridOwnerAddressView } from '@/lib/actor-registry/gridOwnerAddresses'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'

export type AddressState = { ownerId: string | null; view: GridOwnerAddressView | null; ok: boolean; message: string | null }
const fields = ['email', 'contactName', 'phone', 'addressLine1', 'addressLine2', 'postalCode', 'city', 'receivingAddress']
const messages: Record<string, string> = {
  grid_owner_address_past_date: 'Välj i dag eller ett senare datum.',
  grid_owner_address_far_date: 'Datumet ligger för långt fram. Välj ett datum inom två år.',
  grid_owner_address_empty: 'Fyll i minst en ny uppgift.',
  grid_owner_address_invalid: 'En uppgift har fel format. Kontrollera mejladress och telefonnummer.',
  grid_owner_address_technical: 'Adressen tar emot elhandelns meddelanden och kan inte användas för vanliga mejl. Ange en annan kontaktadress.',
  grid_owner_address_receiving_invalid: 'Mottagningsadressen kan inte användas. Kontrollera den med nätägaren.',
  grid_owner_address_receiving_same: 'Elregistret har redan den mottagningsadressen.',
  grid_owner_address_already_planned: 'Det finns redan en planerad ändring av samma uppgift. Ångra den först.',
  grid_owner_address_in_force: 'Ändringen gäller redan och kan inte ångras. Gör en ny ändring i stället.',
  grid_owner_address_owner_missing: 'Nätägaren finns inte längre. Ladda om sidan.',
  grid_owner_address_forbidden: 'Bara en superadministratör får ändra nätägares uppgifter.',
}

export async function gridOwnerAddressAction(previous: AddressState, form: FormData): Promise<AddressState> {
  const who = await requirePlatformAdminActionAccess()
  const value = (name: string) => { const raw = form.get(name); return typeof raw === 'string' ? raw.trim() : '' }
  const ownerId = value('owner') || null, action = value('action')
  let ok = true, message: string | null = null
  try {
    if (!who.roles.some(isPlatformSuperAdminRole)) throw Error('grid_owner_address_forbidden')
    if (action === 'save') {
      if (!ownerId || !/^\d{4}-\d{2}-\d{2}$/.test(value('validFrom'))) throw Error(ownerId ? 'grid_owner_address_past_date' : 'grid_owner_address_owner_missing')
      await planGridOwnerAddress({ actorUserId: who.userId, gridOwnerId: ownerId, validFrom: value('validFrom'), purpose: value('purpose') || null,
        changes: Object.fromEntries(fields.map(name => [name, value(name)]).filter(([, entry]) => entry)) })
      message = 'Ändringen är sparad. Den gäller alla bolag, även nya.'
    } else if (action === 'undo') {
      await undoGridOwnerAddress(who.userId, value('change'))
      message = 'Den planerade ändringen är ångrad.'
    }
  } catch (error) {
    ok = false
    message = messages[error instanceof Error ? error.message : ''] ?? 'Ändringen kunde inte sparas. Ladda om sidan och försök igen.'
  }
  const view = ok || messages.grid_owner_address_forbidden !== message
    ? await readGridOwnerAddresses(who.userId, ownerId).catch(() => null) : null
  if (!view && ok) { ok = false; message = 'Uppgifterna kunde inte läsas. Ladda om sidan.' }
  if (ok && action !== 'show') revalidatePath('/admin/network-owners')
  return { ownerId, view: view ?? previous.view, ok, message }
}
