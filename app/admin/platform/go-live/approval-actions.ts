'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { getCompanyProductionReadiness, runProductionDryRun } from '@/lib/ediel/productionReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { capabilityLabel, readProductionActivationOptions, readProductionSelection, readyCapabilities, selectionProblem } from '@/lib/ediel/productionActivation'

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

type ProductionState = { state: string; state_version: number; first_live_send_approved_at: string | null }

async function readState(companyId: string): Promise<ProductionState | null> {
  const { data, error } = await supabaseService.from('ediel_production_state').select('state,state_version,first_live_send_approved_at').eq('company_id', companyId).maybeSingle()
  if (error) throw error
  return data as ProductionState | null
}

/** Ett nekande med färdig text till användaren. */
class Refusal extends Error {}

function failureText(error: unknown): string {
  if (error instanceof Refusal) return error.message
  const text = String((error as { message?: unknown } | null)?.message ?? '')
  if (text.includes('version_conflict')) return 'Bolagets läge ändrades under tiden. Ladda om sidan och försök igen.'
  if (text.includes('ediel_outbox_')) return 'Ett meddelande som spärren har stoppat saknar uppgifter och kan inte köas igen. Bolaget är inte aktiverat.'
  if (/readiness|snapshot|dry_run/.test(text)) return 'Kontrollen eller provkörningen är inte längre aktuell. Ladda om sidan och försök igen.'
  if (/_not_authorized|_forbidden/.test(text)) return 'Bara en plattformsadministratör får godkänna bolaget.'
  return text || 'Bolaget kunde inte godkännas för produktion.'
}

const heldProblem = (held: number, confirmed: number) => held === 0 || held === confirmed ? null
  : `Spärren har stoppat ${held} meddelanden. De köas igen när bolaget aktiveras. Kontrollera dem och bekräfta antalet.`

/** Häver spärren eller aktiverar bolaget för de roller som har godkända aktörstester. Inget meddelande skapas. */
export async function approveCompanyProductionAction(formData: FormData) {
  const companyId = required(formData, 'company_id')
  const target = returnPath(formData, companyId)
  const admin = await requirePlatformAdminActionAccess()
  const confirmedHeld = Number(String(formData.get('confirm_held_messages') ?? '0'))
  let included = ''
  let held = 0

  try {
    const selection = readProductionSelection(formData)
    // Läget läses först. Pausas eller spärras bolaget medan kontrollerna går stämmer versionen inte, och inget aktiveras.
    const before = await readState(companyId)
    if (before?.state === 'paused') throw new Refusal('Bolaget är pausat. Använd Återuppta när pausen ska avslutas.')
    if (before?.state === 'live' && before.first_live_send_approved_at) throw new Refusal('Bolaget är redan i drift. Inget ändrades.')

    const first = await readProductionActivationOptions(companyId, admin.userId)
    const problem = selectionProblem(first, selection) ?? heldProblem(first.heldMessages, confirmedHeld)
    if (problem) throw new Refusal(problem)

    // Provkörningen gör och sparar en egen kontroll först.
    const dryRun = await runProductionDryRun(companyId, admin.userId, selection)
    if (!dryRun.success) {
      throw new Refusal(`Bolaget kan inte godkännas: ${dryRun.blockingIssues.map((issue) => issue.message).join(' · ')}`)
    }

    // Läs en gång till, så att övergången använder den senast sparade kontrollen och provkörningen för samma uppgifter.
    const readiness = await getCompanyProductionReadiness(companyId, { checkedBy: admin.userId, persist: true })
    if (readiness.blockingIssues.length > 0) {
      throw new Refusal(`Bolaget kan inte aktiveras: ${readiness.blockingIssues.map((issue) => issue.message).join(' · ')}`)
    }
    if (!['allowed', 'warning'].includes(readiness.latestDryRun.status ?? '')) throw new Refusal('En aktuell och godkänd provkörning saknas.')
    if (!readiness.latestCheck.id || !readiness.latestDryRun.id || !readiness.configurationSnapshot.id) throw new Refusal('Kontrollen är ofullständig.')
    // Aktörstestet kan ha upphört att gälla medan kontrollerna gick.
    const options = await readProductionActivationOptions(companyId, admin.userId)
    const late = selectionProblem(options, selection) ?? heldProblem(options.heldMessages, confirmedHeld)
    if (late) throw new Refusal(late)
    held = options.heldMessages
    included = readyCapabilities(options).map(capabilityLabel).join('; ')

    const transition = async (state: 'prepared' | 'live', version: number | null) => {
      const { data, error } = await supabaseService.rpc('canonical_transition_ediel_production', {
        p_company_id: companyId,
        p_target_state: state,
        p_expected_state_version: version,
        p_configuration_snapshot_id: readiness.configurationSnapshot.id,
        p_readiness_check_id: readiness.latestCheck.id,
        p_dry_run_id: readiness.latestDryRun.id,
        p_reason: `Godkänt efter aktuell kontroll och provkörning. Omfattar: ${included}.`,
        p_actor_user_id: admin.userId,
        p_idempotency_key: `one-click-production-${state === 'live' ? 'approval' : 'prepare'}:${companyId}:${readiness.latestCheck.id}`,
      })
      if (error) throw error
      return Number((data as { state_version?: unknown } | null)?.state_version)
    }
    let version = before?.state_version ?? null
    // Ett nytt bolag går först till förberett, med samma kontroll.
    if (!before || ['disabled', 'configuring'].includes(before.state)) version = await transition('prepared', version)
    await transition('live', version)

    // Knappen är också administratörens godkännande av den första sändningen.
    if (!before?.first_live_send_approved_at) {
      const firstSend = await supabaseService.rpc('canonical_approve_first_live_send', {
        p_company_id: companyId,
        p_readiness_check_id: readiness.latestCheck.id,
        p_actor_user_id: admin.userId,
        p_idempotency_key: `one-click-first-live-send:${companyId}:${readiness.latestCheck.id}`,
      })
      if (firstSend.error) throw firstSend.error
    }
  } catch (error) {
    revalidate(companyId)
    redirect(`${target}?status=blocked&message=${encodeURIComponent(`${failureText(error)} Inget skickades.`)}`)
  }

  revalidate(companyId)
  redirect(`${target}?status=live&message=${encodeURIComponent(`Bolaget är godkänt för produktion: ${included}. ${held > 0 ? `${held} meddelanden som spärren hade stoppat har köats igen.` : 'Inget skickades.'}`)}`)
}
