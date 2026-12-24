'use server'

// SV.07, B.Q28: en annan uppsägning än hävning anmäls skriftligt till nätföretaget, på en kontaktväg
// som registreras per nätföretag. Den godtas först när en plattformsadministratör uttryckligen har
// godkänt den här, med bevisreferens. Ediel är ingen sådan kontaktväg. Godkännandets
// tid och godkännare sätts i databasen; behörigheten prövas både här och i databasen.
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import {
  approveGridOwnerTerminationNoticeChannel,
  revokeGridOwnerTerminationNoticeChannel,
  TERMINATION_NOTICE_CHANNEL_TYPES,
  type TerminationNoticeChannelType,
} from '@/lib/customer-contracts/terminationGridNotice'
import { isUuid } from '@/lib/validation/uuid'

const APPROVED = 'Kanalen är godkänd för anmälan av uppsägning till den här nätägaren.'
const ALREADY = 'Kanalen var redan godkänd för den här nätägaren.'
const REVOKED = 'Godkännandet är återkallat. Anmälningar som redan gjorts påverkas inte.'
const FAILURE = 'Godkännandet kunde inte sparas. Kontrollera uppgifterna och försök igen.'

const REFUSALS: ReadonlyArray<readonly [string, string]> = [
  ['termination_notice_channel_approval_forbidden', 'Endast plattformsadministratör kan godkänna kanaler.'],
  ['termination_notice_channel_invalid', 'Kontrollera kanaltyp, adress och bevisreferens. Ett internt köbesked kan inte godkännas som kanal.'],
  ['termination_notice_channel_grid_owner_unknown', 'Nätägaren finns inte.'],
  ['termination_notice_channel_not_found', 'Godkännandet finns inte eller är redan återkallat.'],
]

/** Fel med text skriven för sidan; allt annat visas som ett allmänt fel. */
class InputError extends Error {}

function text(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function refusal(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  for (const [code, text] of REFUSALS) if (message.includes(code)) return text
  return FAILURE
}

function done(gridOwnerId: string, status: 'success' | 'error', message: string): never {
  const params = new URLSearchParams({ status, message })
  redirect(`/admin/network-owners/${gridOwnerId}/contact-channels?${params.toString()}`)
}

function isChannelType(value: string): value is TerminationNoticeChannelType {
  return (TERMINATION_NOTICE_CHANNEL_TYPES as readonly string[]).includes(value)
}

export async function approveTerminationNoticeChannelAction(formData: FormData): Promise<void> {
  const { userId } = await requirePlatformAdminActionAccess()
  const gridOwnerId = text(formData, 'grid_owner_id')
  if (!isUuid(gridOwnerId)) throw new Error('Nätägare saknas eller är ogiltig.')
  let message = APPROVED
  try {
    const channelType = text(formData, 'channel_type')
    const address = text(formData, 'address')
    const evidenceReference = text(formData, 'evidence_reference')
    if (!isChannelType(channelType)) throw new InputError('Välj e-post, portal eller annan kanal.')
    if (!address || !evidenceReference) throw new InputError('Ange adress eller identifierare och bevisreferens.')
    if (text(formData, 'confirmed') !== 'on') throw new InputError('Bekräfta att nätägaren uttryckligen har godkänt kanalen.')
    const result = await approveGridOwnerTerminationNoticeChannel({ gridOwnerId, channelType, address, evidenceReference, actorUserId: userId })
    if (result.result === 'existing') message = ALREADY
  } catch (error) {
    unstable_rethrow(error)
    done(gridOwnerId, 'error', error instanceof InputError ? error.message : refusal(error))
  }
  revalidatePath(`/admin/network-owners/${gridOwnerId}/contact-channels`)
  revalidatePath('/admin/operations/lagkrav')
  done(gridOwnerId, 'success', message)
}

export async function revokeTerminationNoticeChannelAction(formData: FormData): Promise<void> {
  const { userId } = await requirePlatformAdminActionAccess()
  const gridOwnerId = text(formData, 'grid_owner_id')
  if (!isUuid(gridOwnerId)) throw new Error('Nätägare saknas eller är ogiltig.')
  try {
    const channelId = text(formData, 'channel_id')
    if (!isUuid(channelId)) throw new InputError('Godkännandet saknas.')
    // Databasen återkallar bara om godkännandet hör till just den här nätägaren.
    await revokeGridOwnerTerminationNoticeChannel({ gridOwnerId, channelId, actorUserId: userId })
  } catch (error) {
    unstable_rethrow(error)
    done(gridOwnerId, 'error', error instanceof InputError ? error.message : refusal(error))
  }
  revalidatePath(`/admin/network-owners/${gridOwnerId}/contact-channels`)
  revalidatePath('/admin/operations/lagkrav')
  done(gridOwnerId, 'success', REVOKED)
}
