'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { createHash, randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isPlatformAdminContext, requireAdminActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { retryProductionApprovalAfterSave } from '@/lib/ediel/productionApprovalRetry'
import { supabaseService } from '@/lib/supabase/service'
import { listOperationalCompaniesForUser } from '@/lib/tenant/scope'
import { inviteStaff, changeStaffRole, disableStaff, reactivateStaff, type StaffCommandContext } from '@/lib/tenant/staffCommands'
import { after } from 'next/server'
import { processInitialAdminInvite } from '@/lib/tenant/provisioningWorker'
import { newReceiptDraftVersion } from '@/lib/production/receiptTermsDefault'
import { provisionCompanyInvitation } from '@/lib/auth/companyInvitationFlow'
import {
  getCompanyById,
  getCompanyDeleteBlockers,
  logTenantGovernanceEvent,
  normalizeCompanyStatus,
  type CompanyOperationalStatus,
  type GovernanceEventAction,
} from '@/lib/tenant/governance'
import {
  canTransitionCompanyStatus,
  isCompanyWritableInTenantWorkspace,
} from '@/lib/tenant/lifecycle'
import { seedDefaultCompanyEmailConfiguration } from '@/lib/email/bootstrap'
import { seedCompanyOnboardingTasks } from '@/lib/onboarding/companyReadiness'

export type CompanyActionState = {
  ok: boolean
  message: string
}

const INVALID_COMPANY_ORGANIZATION_NUMBER = 'Ange ett giltigt svenskt organisationsnummer med kontrollsiffra.'
const ACTIVE_COMPANY_STATUSES: CompanyOperationalStatus[] = ['active', 'onboarding']
const GOVERNANCE_COMPANY_STATUSES: CompanyOperationalStatus[] = [
  'active',
  'paused',
  'suspended',
  'closed',
  'archived',
  'pending_deletion',
]

function normalizeText(value: FormDataEntryValue | null): string {
  return String(value ?? '').trim()
}

function normalizeEmail(value: FormDataEntryValue | null): string {
  return normalizeText(value).toLowerCase()
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    const message = record.message ?? record.error_description ?? record.error
    const code = record.code ? ` · kod: ${String(record.code)}` : ''
    if (typeof message === 'string') return `${message}${code}`
  }
  return fallback
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120)
}

function normalizeCustomerNumberPrefix(value: FormDataEntryValue | null): string | null {
  const prefix = normalizeText(value).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!prefix) return null
  if (!/^[A-Z0-9]{2,12}$/.test(prefix)) {
    throw new Error('Kundnummerprefix måste vara 2–12 tecken och bara innehålla A–Z eller 0–9.')
  }
  return prefix
}

async function getCurrentUserId(): Promise<string> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) throw new Error('Inloggning krävs.')
  return user.id
}

function parseCompanyStatus(value: string): CompanyOperationalStatus {
  const normalized = normalizeCompanyStatus(value)
  if (!GOVERNANCE_COMPANY_STATUSES.includes(normalized)) {
    throw new Error('Ogiltig bolagsstatus.')
  }
  return normalized
}

function governanceActionForStatus(status: CompanyOperationalStatus): GovernanceEventAction {
  if (status === 'active') return 'SUPERADMIN_COMPANY_REACTIVATED'
  if (status === 'paused') return 'SUPERADMIN_COMPANY_PAUSED'
  if (status === 'suspended') return 'SUPERADMIN_COMPANY_SUSPENDED'
  if (status === 'closed') return 'SUPERADMIN_COMPANY_CLOSED'
  if (status === 'archived') return 'SUPERADMIN_COMPANY_ARCHIVED'
  return 'SUPERADMIN_COMPANY_DELETION_REQUESTED'
}

async function assertCanManageCompanyUsers(companyId: string) {
  const context = await requireAdminActionAccess({ allOf: ['users.write'] })
  if (isPlatformAdminContext(context)) return context

  const memberships = await listOperationalCompaniesForUser(context.userId)
  const membership = memberships.find((row) => row.companyId === companyId)

  if (
    !membership
    || !isCompanyWritableInTenantWorkspace(membership.companyStatus)
    || !['owner', 'admin', 'company_admin'].includes(membership.membershipRole)
  ) {
    throw new Error('Du kan bara hantera användare i ett aktivt eget elhandelsbolag.')
  }

  return context
}

type TenantLifecycleTransitionResult = {
  ok?: boolean
  changed?: boolean
  code?: string
  status?: string
  state_version?: number
  blocking_reasons?: Array<{ code?: string; message?: string; task_key?: string }>
}

function tenantLifecycleTransitionAccepted(
  result: TenantLifecycleTransitionResult | null,
  requestedStatus: CompanyOperationalStatus,
): boolean {
  if (!result) return false
  if (result.ok === true || result.changed === true) return true
  if (result.changed === false && result.status === requestedStatus) {
    return !result.code || result.code === 'tenant_lifecycle_unchanged'
  }
  return false
}

async function setCompanyStatus(input: {
  companyId: string
  status: CompanyOperationalStatus
  actorUserId: string
  reason: string | null
  expectedVersion?: number
}) {
  let expectedStateVersion = input.expectedVersion
  // De separata stegen för radering har inte bolagslistans statusformulär.
  if (expectedStateVersion === undefined && (input.status === 'pending_deletion' || input.status === 'deleted_test_only')) {
    const { data, error } = await supabaseService.from('companies').select('lifecycle_state_version').eq('id', input.companyId).single()
    if (error) throw error
    expectedStateVersion = Number(data.lifecycle_state_version)
  }
  if (expectedStateVersion === undefined || !Number.isSafeInteger(expectedStateVersion) || expectedStateVersion < 0) {
    throw new Error(adminProblem('GX-COMPANIES-F40', 'Bolagets status kunde inte verifieras. Ladda om bolagslistan och försök igen.'))
  }
  const idempotencyKey =
    `tenant-lifecycle:${input.companyId}:${input.status}:v${expectedStateVersion}`

  const { data: transition, error: transitionError } = await supabaseService
    .rpc('canonical_transition_tenant_lifecycle', {
      p_company_id: input.companyId,
      p_target_status: input.status,
      p_expected_state_version: expectedStateVersion,
      p_reason: input.reason,
      p_actor_user_id: input.actorUserId,
      p_idempotency_key: idempotencyKey,
    })
  if (transitionError?.message?.startsWith('tenant_state_version_conflict')) {
    throw new Error('Bolagets status har ändrats sedan sidan öppnades. Ladda om bolagslistan och kontrollera den nya statusen.')
  }
  if (transitionError) throw transitionError
  const result = transition as TenantLifecycleTransitionResult | null
  if (!tenantLifecycleTransitionAccepted(result, input.status)) {
    const guidance = new Map([
      ['tenant_missing_required_scopes', 'Öppna Hemsida och Mina sidor, anslut bolagets hemsida och kontrollera behörigheterna under Avancerat.'],
      ['tenant_missing_contract_channel', 'Öppna Avtal, välj bolag och aktivera en avtalsmall för kundregistrering. Öppna sedan Styr hemsidepublicering och välj Publicera på hemsidan.'],
      ['tenant_website_not_ready', 'Hemsidan kan ännu inte visa bolagets avtal. Kontrollera publiceringsläget under Avtal.'],
      ['tenant_applications_not_ready', 'Hemsidan kan ännu inte ta emot nya avtal. Kontrollera vad som återstår i hemsidans startkontroll.'],
    ])
    const blockers = (result?.blocking_reasons ?? [])
      .map((item) => guidance.get(item.code ?? '') ?? item.message ?? item.code)
      .filter(Boolean)
    const error = new Error(
      blockers.length > 0
        ? `Det gick inte att ändra bolagets status. ${blockers.join(' ')}`
        : 'Det gick inte att ändra bolagets status. Läs in bolagslistan igen och kontrollera vad som återstår.',
    ) as Error & { code?: string; blockingReasons?: typeof blockers }
    error.code = result?.code ?? 'tenant_lifecycle_conflict'
    error.blockingReasons = blockers
    throw error
  }

  const { data, error } = await supabaseService
    .from('companies')
    .select('id,name,status')
    .eq('id', input.companyId)
    .single()
  if (error) throw error
  if (input.expectedVersion !== undefined && data.status !== input.status) {
    throw new Error('Bolagets status har ändrats. Ladda om bolagslistan innan du försöker igen.')
  }
  return data as { id: string; name: string; status: string }
}

function revalidateCompanyLifecycleViews(companyId: string) {
  revalidatePath('/admin/companies')
  revalidatePath(`/admin/companies/${companyId}`)
  revalidatePath(`/admin/companies/${companyId}/users`)
  revalidatePath('/admin/controltower')
  revalidatePath('/admin/ediel/control-tower')
  revalidatePath('/admin/platform/go-live')
  revalidatePath(`/admin/platform/go-live/${companyId}`)
  revalidatePath('/admin/platform/api-clients')
}

async function verifyCompanyCreated(companyId: string) {
  const { data, error } = await supabaseService
    .from('companies')
    .select('id,name,slug,status,org_number,primary_contact_email,created_by')
    .eq('id', companyId)
    .maybeSingle()

  if (error) throw new Error(`Bolaget skapades men kunde inte verifieras i databasen: ${errorMessage(error, 'Okänt databasfel')}`)
  if (!data?.id) throw new Error('Bolaget skapades inte korrekt i databasen. Ingen companies-rad kunde verifieras efter insert.')
  return data
}

export async function createCompanyAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  let createdCompanyId: string | null = null
  let provisioningActorUserId: string | null = null

  try {
    await requirePlatformAdminActionAccess()
    const actorUserId = await getCurrentUserId()
    provisioningActorUserId = actorUserId

    const name = normalizeText(formData.get('name'))
    const orgNumber = normalizeText(formData.get('org_number')) || null
    const legalCompanyId = normalizeText(formData.get('legal_company_id'))
    if (legalCompanyId && (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(legalCompanyId) || !orgNumber)) {
      return { ok: false, message: 'Välj ett aktivt huvudbolag med organisationsnummer.' }
    }
    const customerNumberPrefix = normalizeCustomerNumberPrefix(formData.get('customer_number_prefix'))
    const primaryContactEmail = normalizeEmail(formData.get('primary_contact_email')) || null
    const primaryContactName = normalizeText(formData.get('primary_contact_name')) || null
    const phone = normalizeText(formData.get('phone')) || null
    const website = normalizeText(formData.get('website')) || null
    const initialAdminEmail = normalizeEmail(formData.get('admin_email'))
    const initialAdminName = normalizeText(formData.get('admin_name')) || primaryContactName

    if (!name) return { ok: false, message: 'Bolagsnamn krävs.' }
    if (orgNumber && !/[0-9]/.test(orgNumber)) {
      return { ok: false, message: INVALID_COMPANY_ORGANIZATION_NUMBER }
    }

    const slug = slugify(normalizeText(formData.get('slug')) || name)
    if (!slug) return { ok: false, message: 'Ange ett kortnamn med bokstäver eller siffror.' }
    const industry = normalizeText(formData.get('industry')) || 'electricity_supplier'
    if (industry !== 'electricity_supplier' && industry !== 'energy_service_company') {
      return { ok: false, message: 'Välj elhandlare eller energitjänsteföretag.' }
    }
    // Äldre anrop skickar ingen nyckel. Formuläret behåller samma nyckel vid ett nytt försök.
    const formKey = normalizeText(formData.get('provision_key'))
    const provisionKey = formKey || randomUUID()
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(provisionKey)) {
      return { ok: false, message: adminProblem('GX-COMPANIES-D41', 'Ladda om formuläret och försök igen.', 'input') }
    }
    const workspaceId = legalCompanyId ? provisionKey : null
    const idempotencyKey = `tenant-provision:${provisionKey}`
    const args = {
      p_command: {
        name,
        slug,
        organization_number: orgNumber,
        ...(workspaceId ? { company_id: workspaceId, legal_company_id: legalCompanyId } : {}),
        customer_number_prefix: customerNumberPrefix,
        primary_contact_email: primaryContactEmail,
        primary_contact_name: primaryContactName,
        phone,
        website,
        industry,
        metadata: {
          ...(!workspaceId ? { receipt_terms_draft_version: newReceiptDraftVersion } : {}),
          ...(formData.get('test_company') === 'true' ? { test_company: true } : {}),
        },
        actor_user_id: actorUserId,
        idempotency_key: idempotencyKey,
        // Provisioneringen binder övriga fält. Inbjudan och aktören måste också höra till samma försök.
        ...(formKey ? { form_request_hash: createHash('sha256')
          .update(JSON.stringify([actorUserId, initialAdminEmail, initialAdminName])).digest('hex') } : {}),
      },
    }
    const { data: provisionedCompany, error: companyError } = workspaceId
      ? await supabaseService.rpc('gridex_provision_company_workspace', args)
      : await supabaseService.rpc('canonical_provision_company', args)
    if (companyError?.code === '23514' && companyError.message === 'invalid_swedish_organization_number') {
      return { ok: false, message: INVALID_COMPANY_ORGANIZATION_NUMBER }
    }
    if (companyError?.code === '23505') {
      if (companyError.message.includes('"ux_companies_normalized_org"')) {
        return { ok: false, message: 'Organisationsnumret är redan registrerat. Välj det befintliga bolaget för en separat arbetsyta eller kontrollera numret och arkiverade bolag.' }
      }
      if (companyError.message.includes('"ux_companies_slug"') || companyError.message.includes('"companies_slug_key"')) {
        return { ok: false, message: 'Kortnamnet är upptaget. Ange ett annat kortnamn.' }
      }
    }
    if (workspaceId && companyError?.message === 'workspace_owner_invalid') {
      return { ok: false, message: 'Huvudbolaget är inte aktivt eller organisationsnumret stämmer inte. Ladda om bolagslistan.' }
    }
    if (workspaceId && companyError?.code === 'PGRST202') {
      return { ok: false, message: 'Separata arbetsytor är ännu inte aktiverade i databasen. Inget bolag skapades.' }
    }
    if (companyError?.message === 'idempotency_key_payload_mismatch') {
      return { ok: false, message: 'Det här formuläret användes med andra uppgifter. Kontrollera bolagslistan innan du försöker igen.' }
    }
    if (companyError) throw companyError
    const provisionedResult = provisionedCompany as { company_id?: string | null; idempotent_replay?: boolean } | null
    if (workspaceId && provisionedResult?.company_id !== workspaceId) {
      return { ok: false, message: 'Arbetsytans ID kunde inte verifieras. Kontrollera bolagslistan innan du försöker igen.' }
    }
    // Ett omtag får aldrig bjuda in, återkalla eller arkivera på det första anropets vägnar.
    if (provisionedResult?.idempotent_replay === true) {
      return { ok: false, message: 'Formuläret har redan behandlats. Kontrollera bolagets status i bolagslistan, även bland arkiverade bolag.' }
    }
    if (formKey && provisionedResult?.idempotent_replay !== false) {
      return { ok: false, message: 'Det gick inte att bekräfta om bolaget är nytt. Kontrollera bolagslistan och inbjudningarna innan du fortsätter.' }
    }
    createdCompanyId = provisionedResult?.company_id ?? null
    if (!createdCompanyId) throw new Error('Det gick inte att bekräfta att bolaget skapades. Kontrollera bolagslistan innan du försöker igen.')
    const verified = await verifyCompanyCreated(createdCompanyId)
    if (formKey && (verified.id !== createdCompanyId || verified.status !== 'onboarding')) {
      return { ok: false, message: 'Bolaget kunde inte bekräftas som nyskapat. Kontrollera statusen i bolagslistan innan du fortsätter.' }
    }
    await seedDefaultCompanyEmailConfiguration(createdCompanyId)
    await seedCompanyOnboardingTasks(createdCompanyId).catch((error) =>
      console.warn('Company onboarding checklist could not be seeded', error),
    )

    const companyId = createdCompanyId
    const key = initialAdminEmail
      ? `tenant-invitation:${companyId}:${createHash('sha256').update(`${initialAdminEmail}:company_admin`).digest('hex')}`
      : null
    if (initialAdminEmail && key) {
      await provisionCompanyInvitation({
        companyId,
        idempotencyKey: key,
        companyName: name,
        email: initialAdminEmail,
        fullName: initialAdminName || null,
        membershipRole: 'company_admin',
        roleKey: 'company_admin',
        actorUserId,
        source: 'create_company_initial_admin',
        sendEmail: true,
      })
    }

    await logTenantGovernanceEvent({
      action: 'SUPERADMIN_COMPANY_CREATED',
      actorUserId,
      companyId: createdCompanyId,
      reason: workspaceId ? 'Separat arbetsyta skapades' : 'Bolag skapades',
      metadata: {
        name,
        orgNumber,
        ...(workspaceId ? { legalCompanyId } : {}),
        customerNumberPrefix,
        accountFlow: initialAdminEmail ? 'verified_auth_invitation_link' : 'company_without_initial_admin',
        canonicalProvisioningIdempotencyKey: idempotencyKey,
      },
    })

    revalidateCompanyLifecycleViews(createdCompanyId)
    revalidatePath('/admin/users')
    if (key) {
      // Scheduling and delivery failures leave the durable job for cron.
      const deferred = () => console.warn('[company-create] Initial invitation deferred to provisioning cron')
      try {
        after(async () => { await processInitialAdminInvite(companyId, key).catch(deferred) })
      } catch {
        deferred()
      }
    }


    return {
      ok: true,
      message: workspaceId
        ? 'Arbetsytan skapades. Kunder flyttas inte automatiskt. Kontrollera aktivering och kundflöden innan användning.'
        : industry === 'energy_service_company'
        ? 'Energitjänsteföretaget skapades.' + (initialAdminEmail ? ' Den bolagsansvariga får åtkomst efter att ha godkänt inbjudan.' : '')
        : initialAdminEmail
        ? 'Elhandelsbolaget har skapats. Den bolagsansvariga får åtkomst efter att ha tackat ja via länken i inbjudan.'
        : 'Elhandelsbolaget skapades i databasen och verifierades.',
    }
  } catch (error) {
    if (createdCompanyId) {
      const { error: invitationError } = await supabaseService
        .from('company_invitations')
        .update({
          status: 'invitation_revoked',
          revoked_at: new Date().toISOString(),
          metadata: { db3_create_company_rollback: true, reason: errorMessage(error, 'Bolaget kunde inte skapas.') },
        })
        .eq('company_id', createdCompanyId)

      if (!provisioningActorUserId) {
        throw new Error('Det gick inte att bekräfta vem som skapade bolaget. Kontrollera bolagets status i bolagslistan.')
      }
      const { data: archive, error: archiveError } = await supabaseService.rpc('canonical_transition_tenant_lifecycle', {
        p_company_id: createdCompanyId,
        p_target_status: 'archived',
        p_expected_state_version: null,
        p_reason: 'Bolagsskapande avbröts innan flödet blev komplett.',
        p_actor_user_id: provisioningActorUserId,
        p_idempotency_key: `tenant-provision-compensation:${createdCompanyId}`,
      })
      // Ett halvfärdigt bolag får inte ligga kvar utan att någon får veta det.
      const archived = tenantLifecycleTransitionAccepted(archive as TenantLifecycleTransitionResult | null, 'archived')
      const remains = archiveError || (archive !== null && !archived)
      if (invitationError || remains) {
        console.error('[company-create] Clean-up failed', { companyId: createdCompanyId, invitation: invitationError?.code, archive: archiveError?.code })
        return { ok: false, message: `Bolaget kunde inte skapas klart, och städningen misslyckades. ${[
          archived && 'Bolaget arkiverades.', remains && 'Bolaget finns kvar i bolagslistan och behöver arkiveras.', invitationError && 'Inbjudan kan fortfarande vara giltig och behöver återkallas.',
        ].filter(Boolean).join(' ')}` }
      }
      if (archived) return { ok: false, message: 'Bolaget kunde inte skapas klart och arkiverades. Kontrollera bolagslistan innan du försöker igen.' }
    }

    return { ok: false, message: errorMessage(error, 'Bolaget kunde inte skapas.') }
  }
}

function staffOpsContext(companyId: string, context: Awaited<ReturnType<typeof assertCanManageCompanyUsers>>): StaffCommandContext {
  return { companyId, actorUserId: context.userId, permissions: context.permissions, channel: 'ops', actorIsPlatformAdmin: isPlatformAdminContext(context) }
}

export async function inviteCompanyUserAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  try {
    const companyId = normalizeText(formData.get('company_id'))
    const context = await assertCanManageCompanyUsers(companyId)
    await inviteStaff(staffOpsContext(companyId, context), {
      email: normalizeEmail(formData.get('email')),
      fullName: normalizeText(formData.get('full_name')) || null,
      roleKey: normalizeText(formData.get('role_key')) || 'company_admin',
    })
    revalidatePath(`/admin/companies/${companyId}/users`)
    revalidatePath('/admin/users')
    revalidatePath('/admin/company-settings')
    return { ok: true, message: 'Inbjudan köades för säker leverans. Åtkomst skapas när användaren verifierar och accepterar länken.' }
  } catch (error) {
    return { ok: false, message: errorMessage(error, 'Användaren kunde inte bjudas in.') }
  }
}

export async function setCompanyOperationalStatusAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  try {
    await requirePlatformAdminActionAccess()
    const actorUserId = await getCurrentUserId()
    const companyId = normalizeText(formData.get('company_id'))
    const nextStatus = parseCompanyStatus(normalizeText(formData.get('next_status')))
    const reason = normalizeText(formData.get('reason')) || null

    if (!companyId) return { ok: false, message: 'Bolag saknas.' }
    if (!ACTIVE_COMPANY_STATUSES.includes(nextStatus) && !reason) {
      return { ok: false, message: 'Ange anledning för styrningsåtgärden.' }
    }
    const company = await getCompanyById(companyId)
    if (!company) return { ok: false, message: 'Bolaget hittades inte.' }
    const currentStatus = normalizeCompanyStatus(company.status)
    if (nextStatus === 'deleted_test_only') {
      return {
        ok: false,
        message:
          'Välj Stäng felregistrerat testbolag så att bolagets historik kontrolleras.',
      }
    }
    if (!canTransitionCompanyStatus(currentStatus, nextStatus)) {
      return {
        ok: false,
        message: 'Den här ändringen är inte tillåten med bolagets nuvarande status. Läs in bolagslistan igen och välj en tillgänglig åtgärd.',
      }
    }

    const displayed = normalizeText(formData.get('expected_version'))
    const expectedVersion = /^\d+$/.test(displayed) ? Number(displayed) : undefined
    const updated = await setCompanyStatus({ companyId, status: nextStatus, actorUserId, reason, expectedVersion })
    retryProductionApprovalAfterSave(companyId)

    await logTenantGovernanceEvent({
      action: governanceActionForStatus(nextStatus),
      actorUserId,
      companyId,
      reason,
      metadata: {
        previousStatus: company.status,
        nextStatus: updated.status,
        companyName: company.name,
      },
    })

    revalidateCompanyLifecycleViews(companyId)

    return { ok: true, message: `${updated.name} uppdaterades till ${nextStatus}.` }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Bolagsstatus kunde inte uppdateras.' }
  }
}

export async function requestCompanyDeletionAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  const cloned = new FormData()
  cloned.set('company_id', normalizeText(formData.get('company_id')))
  cloned.set('next_status', 'pending_deletion')
  cloned.set('reason', normalizeText(formData.get('reason')) || 'Radering begärd av superadmin')
  return setCompanyOperationalStatusAction(_prevState, cloned)
}

export async function deleteTestCompanyAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  try {
    const { userId: actorUserId } = await requirePlatformAdminActionAccess()
    const companyId = normalizeText(formData.get('company_id'))
    const reason = normalizeText(formData.get('reason'))
    const mark = normalizeText(formData.get('test_mark'))
    const version = normalizeText(formData.get('expected_version'))
    if (!reason || !mark || !/^\d+$/.test(version) || !Number.isSafeInteger(Number(version))) {
      return { ok: false, message: 'Markera först bolaget som testbolag. Läs sedan om sidan och ange en anledning.' }
    }

    if (!companyId) return { ok: false, message: 'Bolag saknas.' }

    const company = await getCompanyById(companyId)
    if (!company) return { ok: false, message: 'Bolaget hittades inte.' }

    const currentStatus = normalizeCompanyStatus(company.status)
    if (currentStatus === 'closed' || currentStatus === 'deleted_test_only') {
      return { ok: false, message: 'Bolaget har redan stängts.' }
    }

    const blockers = await getCompanyDeleteBlockers(companyId)
    if (blockers.length > 0) {
      await logTenantGovernanceEvent({
        action: 'SUPERADMIN_DELETE_BLOCKED_DUE_TO_HISTORY',
        actorUserId,
        companyId,
        reason,
        metadata: { blockers, companyName: company.name, deletionMode: 'test_only_tombstone' },
      })
      return {
        ok: false,
        message: `Testbolaget har historik och får därför vara kvar. ${blockers.map((blocker) => `${blocker.label} ${blocker.count}`).join(' · ')}.`,
      }
    }

    if (currentStatus !== 'pending_deletion' && !canTransitionCompanyStatus(currentStatus, 'pending_deletion')) {
      return { ok: false, message: 'Bolaget kan inte stängas i nuvarande läge.' }
    }
    const closeTestCompany = supabaseService.rpc.bind(supabaseService) as unknown as
      (name: string, args: Record<string, unknown>) => PromiseLike<{data: unknown; error: unknown}>
    const {data, error} = await closeTestCompany('gridex_close_marked_test_company_v1', {
      p_company_id: companyId, p_actor_user_id: actorUserId, p_mark_id: mark,
      p_expected_version: Number(version), p_reason: reason,
    })
    if (error || data !== true) return {
      ok: false, message: 'Testbolaget kunde inte stängas. Kontrollera testmarkering, kunder, avtal och affärer och läs om bolagslistan.',
    }

    await logTenantGovernanceEvent({
      action: 'SUPERADMIN_COMPANY_DELETED_TEST_ONLY',
      actorUserId,
      companyId,
      reason,
      metadata: {
        testMark: mark, blockers: [],
        companyName: company.name,
        deletionMode: 'terminal_tombstone',
        hardDeletePerformed: false,
      },
    })

    revalidateCompanyLifecycleViews(companyId)

    return {
      ok: true,
      message: 'Testbolaget har stängts. Historiken finns kvar.',
    }
  } catch {
    return { ok: false, message: 'Testbolaget kunde inte stängas. Läs om bolagslistan.' }
  }
}

export async function removeUserFromCompanyAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  try {
    const companyId = normalizeText(formData.get('company_id'))
    const context = await assertCanManageCompanyUsers(companyId)
    await disableStaff(staffOpsContext(companyId, context), {
      userId: normalizeText(formData.get('user_id')),
      reason: normalizeText(formData.get('reason')) || null,
    })
    revalidatePath(`/admin/companies/${companyId}/users`)
    revalidatePath('/admin/users')
    revalidatePath('/admin/company-settings')
    return { ok: true, message: 'Användarens åtkomst stängdes av utan att historik raderades.' }
  } catch (error) {
    return { ok: false, message: errorMessage(error, 'Användaren kunde inte stängas av.') }
  }
}

export async function setCompanyUserRoleAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  try {
    const companyId = normalizeText(formData.get('company_id'))
    const context = await assertCanManageCompanyUsers(companyId)
    await changeStaffRole(staffOpsContext(companyId, context), {
      userId: normalizeText(formData.get('user_id')),
      roleKey: normalizeText(formData.get('role_key')) || 'company_admin',
    })
    revalidatePath('/admin/users')
    revalidatePath(`/admin/companies/${companyId}/users`)
    return { ok: true, message: 'Användarens bolagsroll uppdaterades.' }
  } catch (error) {
    return { ok: false, message: errorMessage(error, 'Bolagsrollen kunde inte uppdateras.') }
  }
}

export async function reactivateCompanyUserAction(
  _prevState: CompanyActionState,
  formData: FormData
): Promise<CompanyActionState> {
  try {
    const companyId = normalizeText(formData.get('company_id'))
    const context = await assertCanManageCompanyUsers(companyId)
    await reactivateStaff(staffOpsContext(companyId, context), { userId: normalizeText(formData.get('user_id')) })
    revalidatePath('/admin/users')
    revalidatePath(`/admin/companies/${companyId}/users`)
    return { ok: true, message: 'Användarens bolagsåtkomst återaktiverades.' }
  } catch (error) {
    return { ok: false, message: errorMessage(error, 'Användaren kunde inte återaktiveras.') }
  }
}
