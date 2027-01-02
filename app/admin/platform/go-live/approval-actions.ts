'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { getCompanyProductionReadiness, runProductionDryRun } from '@/lib/ediel/productionReadiness'
import { activateCompanyProduction, readProductionActivationOptions, readProductionSelection, readProductionState, selectionProblem, type ProductionActivationOptions } from '@/lib/ediel/productionActivation'
import { attestProduction, withdrawProductionAttestation } from '@/lib/ediel/productionAttestation'

function includedLabel(text: string) {
  return text.replace(/\b(?:PRODAT|UTILTS)\b/g, family => edielMessageTypeLabel(family))
}

function required(formData: FormData, key: string): string {
  const value = String(formData.get(key) ?? '').trim()
  if (!value) throw new Error(`${key} saknas.`)
  return value
}

function returnPath(formData: FormData, companyId: string): string {
  const value = String(formData.get('redirect_to') ?? '').trim()
  return value.startsWith('/admin/') ? value : `/admin/platform/go-live/${companyId}`
}

function revalidate(companyId: string) {
  revalidatePath(`/admin/platform/go-live/${companyId}`)
  revalidatePath(`/admin/companies/${companyId}`)
  revalidatePath('/admin/platform/go-live')
  revalidatePath('/admin/platform/work-queue')
}

/** Ett nekande med färdig text till användaren. */
class Refusal extends Error {}

const HELD = 'Spärren har stoppat meddelanden som inte är bekräftade, eller så har de ändrats sedan sidan visades. Ladda om sidan, kontrollera dem och bekräfta igen.'

function failureText(error: unknown): string {
  if (error instanceof Refusal) return error.message
  const text = String((error as { message?: unknown } | null)?.message ?? '')
  if (text.includes('ediel_sender_profile_changed')) return adminProblem('GX-PLATFORM-F150', 'Avsändarprofilens godkännande kunde inte bekräftas.', 'verify')
  if (text.includes('ediel_sender_profile_not_approved')) return 'Kontrollera avsändarprofilens Ediel-id, roll och aktörstest.'
  if (text.includes('ediel_production_completion_not_pending')) return 'Inget godkännande väntar på att slutföras. Läs om sidan.'
  if (/version_conflict|activation_state_invalid/.test(text)) return adminProblem('GX-PLATFORM-F151', 'Bolagets läge ändrades under tiden. Ladda om sidan och försök igen.', 'verify')
  if (text.includes('held_messages_unconfirmed')) return HELD
  if (text.includes('selection_not_approved')) return adminProblem('GX-PLATFORM-F152', 'Rollen, koden eller sändningsvägen är inte längre godkänd. Ladda om sidan och försök igen.', 'verify')
  if (text.includes('evidence_not_ready')) return 'Ett obligatoriskt bevis gäller inte längre. Ladda om sidan och se vilket.'
  if (text.includes('ediel_outbox_')) return 'Ett meddelande som spärren har stoppat saknar uppgifter och kan inte köas igen.'
  if (/readiness|snapshot|dry_run/.test(text)) return adminProblem('GX-PLATFORM-F153', 'Kontrollen eller provkörningen är inte längre aktuell. Ladda om sidan och försök igen.', 'verify')
  if (/_not_authorized|_forbidden/.test(text)) return 'Bara en superadmin får sätta bolaget i drift.'
  return text || 'Bolaget kunde inte sättas i drift.'
}

const heldProblem = (options: ProductionActivationOptions, confirmed: string) => options.heldDigest === null || options.heldDigest === confirmed ? null
  : confirmed ? HELD : `Spärren har stoppat ${options.heldMessages} meddelanden. De köas igen när bolaget sätts i drift. Kontrollera dem och bekräfta.`

/** Vad som gäller efter ett fel. Databasen ändrar allt eller inget, men svaret kan ha gått förlorat. */
async function outcomeText(companyId: string, attempted: boolean, version: number | null): Promise<string> {
  if (!attempted) return 'Inget ändrades. Inget skickades.'
  try {
    const now = await readProductionState(companyId)
    if (now?.state !== 'live') return 'Bolaget är inte i drift. Inget skickades.'
    return now.state_version === version ? 'Bolaget var redan i drift.' : 'Bolaget är i drift nu. Kontrollera läget på sidan innan du gör något mer.'
  } catch { return 'Det gick inte att läsa om bolaget är i drift. Ladda om sidan och kontrollera.' }
}

type Mode = 'approve' | 'resume' | 'complete'

async function activate(formData: FormData, mode: Mode) {
  const companyId = required(formData, 'company_id')
  const target = returnPath(formData, companyId)
  const admin = await requirePlatformAdminActionAccess()
  const confirmedHeld = String(formData.get('confirm_held_messages') ?? '').trim()
  let done: { included: string; requeuedMessages: number } | null = null
  let attempted = false
  let version: number | null = null

  try {
    if (mode === 'resume' && String(formData.get('confirmation') ?? '').trim() !== 'RESUME PRODUCTION') throw new Refusal('Skriv RESUME PRODUCTION för att återuppta sändningen.')
    const selection = readProductionSelection(formData)
    // Läget läses först. Pausas eller spärras bolaget medan kontrollerna går stämmer versionen inte, och inget aktiveras.
    const before = await readProductionState(companyId)
    version = before?.state_version ?? null
    if (mode === 'approve' && before?.state === 'paused') throw new Refusal('Bolaget är pausat. Använd Återuppta när pausen ska avslutas.')
    if (mode === 'approve' && before?.state === 'live' && before.first_live_send_approved_at) throw new Refusal('Bolaget är redan i drift.')
    if (mode === 'complete' && (before?.state !== 'live' || !before.first_live_send_approved_at)) throw new Refusal('Slutför gäller bara ett tidigare godkänt bolag i drift.')
    if (mode === 'resume' && before?.state !== 'paused') throw new Refusal('Bolaget är inte pausat.')

    const first = await readProductionActivationOptions(companyId, admin.userId)
    if (!first.mayActivate) throw new Refusal('Bara en superadmin får sätta bolaget i drift.')
    if (mode === 'complete' && !first.completionRequired) throw new Refusal('Inget godkännande väntar på att slutföras. Kontrollera avsändarprofilen och aktörstesterna.')
    const problem = selectionProblem(first, selection) ?? heldProblem(first, confirmedHeld)
    if (problem) throw new Refusal(problem)

    // Provkörningen gör och sparar en egen kontroll först.
    const dryRun = await runProductionDryRun(companyId, admin.userId, selection)
    if (!dryRun.success) throw new Refusal(`Bolaget kan inte sättas i drift: ${dryRun.blockingIssues.map((issue) => issue.message).join(' · ')}`)

    // Läs en gång till, så att övergången använder den senast sparade kontrollen och provkörningen för samma uppgifter.
    const readiness = await getCompanyProductionReadiness(companyId, { checkedBy: admin.userId, persist: true })
    if (readiness.blockingIssues.length > 0) throw new Refusal(`Bolaget kan inte sättas i drift: ${readiness.blockingIssues.map((issue) => issue.message).join(' · ')}`)
    if (!['allowed', 'warning'].includes(readiness.latestDryRun.status ?? '')) throw new Refusal('En aktuell och godkänd provkörning saknas.')
    if (!readiness.latestCheck.id || !readiness.latestDryRun.id || !readiness.configurationSnapshot.id) throw new Refusal('Kontrollen är ofullständig.')

    // Databasen prövar superadmin, rollen, rutten, bevisen och de bekräftade meddelandena igen, och ändrar allt eller inget.
    attempted = true
    done = await activateCompanyProduction({
      mode, actorUserId: admin.userId, companyId, expectedStateVersion: version, configurationSnapshotId: readiness.configurationSnapshot.id,
      readinessCheckId: readiness.latestCheck.id, dryRunId: readiness.latestDryRun.id, heldDigest: confirmedHeld || null,
    })
  } catch (error) {
    revalidate(companyId)
    const text = failureText(error)
    redirect(`${target}?status=blocked&message=${encodeURIComponent(`${text}${/[.!?]$/.test(text) ? '' : '.'} ${await outcomeText(companyId, attempted, version)}`)}`)
  }

  revalidate(companyId)
  const held = done.requeuedMessages > 0 ? `${done.requeuedMessages} meddelanden som spärren hade stoppat har köats igen.` : 'Inget skickades.'
  redirect(`${target}?status=live&message=${encodeURIComponent(`${mode === 'complete' ? 'Godkännandet är slutfört' : mode === 'approve' ? 'Bolaget är godkänt för produktion' : 'Bolaget är i drift igen'}: ${includedLabel(done.included)}. ${held}`)}`)
}

/** Häver spärren eller aktiverar bolaget för de roller som har godkända aktörstester. Inget meddelande skapas. */
export async function approveCompanyProductionAction(formData: FormData) {
  await activate(formData, 'approve')
}

/** Avslutar en paus, med samma prövning som ett nytt godkännande. */
export async function resumeCompanyProductionAction(formData: FormData) {
  await activate(formData, 'resume')
}

/** Tidigare godkända bolag behöver samma fulla prövning för avsändarprofilerna. */
export async function completeCompanyProductionApprovalAction(formData: FormData) {
  await activate(formData, 'complete')
}

const ATTESTATION: Readonly<Record<string, string>> = {
  ediel_attestation_requires_super_admin: 'Bara en superadmin får godkänna för produktion.',
  ediel_attestation_identity_changed: 'Bolagets uppgifter ändrades medan sidan var öppen. Kontrollera dem och godkänn igen.',
  ediel_attestation_ediel_id_missing: 'Bolaget saknar ett entydigt Ediel-id i produktion. Registrera det först.',
  ediel_attestation_role_missing: 'Rollen är inte registrerad för bolaget i produktion.',
  ediel_attestation_role_required: 'Välj minst en roll.',
  ediel_attestation_belongs_to_other_company: 'Ediel-id:t används redan av ett annat bolag.',
  ediel_attestation_input_invalid: 'Kontrollera testdatum och text. Datumet får inte ligga i framtiden.',
  ediel_attestation_reason_required: 'Skriv varför godkännandet tas tillbaka.',
  ediel_attestation_missing: 'Det finns inget godkännande att ta tillbaka. Ladda om sidan.',
}
const attestationText = (error: unknown) => ATTESTATION[String((error as { message?: unknown } | null)?.message ?? '')] ?? failureText(error)

/** Knappen Godkänn för produktion. Superadmin intygar aktörstesterna, och bolaget aktiveras om allt annat är klart. */
export async function attestCompanyProductionAction(formData: FormData) {
  const companyId = required(formData, 'company_id')
  const admin = await requirePlatformAdminActionAccess()
  const target = `/admin/platform/go-live/${companyId}`
  const value = (key: string) => String(formData.get(key) ?? '').trim() || null
  let status: string, message: string
  try {
    if (value('attest') !== 'yes') throw new Refusal('Kryssa i att alla aktörstester är godkända.')
    const outcome = await attestProduction({
      companyId, actorUserId: admin.userId, selection: formData.getAll('selection').map(String), shownDigest: value('digest') ?? '', platform: formData.getAll('platform').map(String),
      heldDigest: value('confirm_held_messages'), reference: value('reference'), note: value('note'), testedOn: value('tested_on'),
    })
    if (outcome.status === 'live' && outcome.gaps?.length) {
      status = 'prepared'
      message = `Godkännandet är sparat och bolaget är i drift, men det du valde nu kan inte användas än. ${outcome.gaps.map((gap) => gap.text).join(' ')} Rätta det, pausa sedan bolaget och återuppta det.`
    } else if (outcome.status === 'live') { status = 'live'; message = `Bolaget är godkänt för produktion${outcome.included ? `: ${includedLabel(outcome.included)}` : ''}. Godkännandet skickade inget.${outcome.waiting ? ` ${outcome.waiting}` : ''}` }
    else {
      status = 'prepared'
      message = `Godkännandet är sparat. ${outcome.gaps.length === 1 ? 'En sak återstår' : `${outcome.gaps.length} saker återstår`}, se listan. Bolaget blir aktivt automatiskt när allt är klart.`
    }
  } catch (error) {
    status = 'blocked'
    message = attestationText(error)
    if (!/[.!?]$/.test(message)) message += '.'
    // Intyget kan vara sparat även om aktiveringen föll. Sidan visar vad som gäller.
    console.error('[production-attestation] approval failed', { companyId, error })
  }
  revalidate(companyId)
  redirect(`${target}?status=${status}&message=${encodeURIComponent(message)}`)
}

/** Tar tillbaka intyget. Affärsmeddelanden stoppas direkt. */
export async function withdrawProductionAttestationAction(formData: FormData) {
  const companyId = required(formData, 'company_id')
  const admin = await requirePlatformAdminActionAccess()
  let status = 'prepared', message = 'Godkännandet är återtaget. Nya affärer och affärsmeddelanden stoppas.'
  try { await withdrawProductionAttestation({ actorUserId: admin.userId, companyId, reason: String(formData.get('reason') ?? '') }) }
  catch (error) { status = 'blocked'; message = attestationText(error) }
  revalidate(companyId)
  redirect(`/admin/platform/go-live/${companyId}?status=${status}&message=${encodeURIComponent(message)}`)
}
