import crypto from 'node:crypto'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { User } from '@supabase/supabase-js'
import { supabaseService } from '@/lib/supabase/service'
import { acceptCompanyInvitationAccess } from '@/lib/auth/companyUserAccess'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isIndependentStaffInvitation, loadInvitationCommandBinding, loadRegisteredStaffInvitationClient, registeredStaffOnboardingOrigin, staffInvitationAcceptUrl, staffInvitationCallbackOrigin } from '@/lib/auth/staffInvitationRouting'
import { ApiInputError } from '@/lib/api/strictRequest'
import { deliverRegisteredStaffInvitation, loadStaffOnboardingAuthority, requireStaffTenantOnboardingReady, staffAuthorityCommand } from '@/lib/auth/tenantStaffDelivery'
import {
  findAuthUserByEmail,
  getBaseAppUrl,
  recordAuthEmailEvent,
  upsertAuthUserProfile,
} from '@/lib/auth/authEmailFlow'

export type CompanyInviteProvisionResult = {
  userId: string | null
  email: string
  wasCreated: boolean
  invitationToken: string
  acceptUrl: string
  emailSent: boolean
  emailError: string | null
}

type CompanyInviteInput = {
  companyId: string
  companyName?: string | null
  email: string
  fullName?: string | null
  membershipRole: string
  roleKey: string
  actorUserId: string | null
  source: string
  /** Utskicket görs alltid av den köade leveransen. En inbjudan utan mejl finns inte. */
  sendEmail?: true
  idempotencyKey?: string
  staffOperation?: 'invite'
  channel?: 'ops' | 'staff_api'
  apiClientId?: string | null
}

type CompanyInvitationRow = {
  id: string
  company_id: string
  email: string
  full_name?: string | null
  membership_role: string | null
  role_key?: string | null
  status: string | null
  invited_user_id?: string | null
  expires_at?: string | null
  metadata?: Record<string, unknown> | null
  company_name?: string | null
}

function normalizeEmail(value: string | null | undefined) {
  return String(value ?? '').trim().toLowerCase()
}

function isIgnorableSchemaError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false
  return ['42P01', '42703', 'PGRST205'].includes(error.code ?? '')
}


export function hashCompanyInvitationToken(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function buildAcceptUrl(token: string) {
  return `${getBaseAppUrl()}/auth/company-invite?token=${encodeURIComponent(token)}`
}

function pendingInvitationResult(data: unknown, email: string, portalOrigin: string | null): CompanyInviteProvisionResult {
  const intent = data as { invitation_id?: string | null; token?: string | null } | null
  if (!intent?.invitation_id || !intent.token) throw new Error('Canonical tenantinbjudan returnerade inte ett komplett durable intent.')
  return { userId: null, email, wasCreated: false, invitationToken: intent.token,
    acceptUrl: portalOrigin ? staffInvitationAcceptUrl(portalOrigin, intent.token) : buildAcceptUrl(intent.token), emailSent: false, emailError: null }
}

/** Trusted OPS-admin adapter only; the native wrapper checks actor/ceiling and canonical intent. */
export async function provisionExternalStaffBootstrapInvitation(input: {
  companyId: string; apiClientId: string; actorUserId: string; email: string;
  fullName?: string | null; roleKey: string; idempotencyKey: string;
}): Promise<CompanyInviteProvisionResult> {
  const authority = await loadStaffOnboardingAuthority(input.companyId, input.apiClientId)
  await requireStaffTenantOnboardingReady(authority)
  const email = normalizeEmail(input.email)
  if (!email || !input.actorUserId || !input.idempotencyKey) throw new Error('Verifierad aktör, mottagare och stabil kommandonyckel krävs.')
  const nativeBootstrap = supabaseService as unknown as { rpc(name: 'gridex_create_external_staff_invitation_v1', args: { p_command: Record<string, unknown> }): Promise<{ data: unknown; error: unknown }> }
  const { data, error } = await nativeBootstrap.rpc('gridex_create_external_staff_invitation_v1', { p_command: {
    ...staffAuthorityCommand(authority), actor_user_id: input.actorUserId, email, full_name: input.fullName ?? null,
    role_key: input.roleKey, idempotency_key: input.idempotencyKey,
  } })
  if (error) throw error
  return pendingInvitationResult(data, email, authority.tenantAuth.origin)
}

async function safeRecordAuthEmailEvent(input: Parameters<typeof recordAuthEmailEvent>[0]): Promise<boolean> {
  try {
    await recordAuthEmailEvent(input)
    return true
  } catch (error) {
    console.warn('Could not record auth/company access event', error)
    return false
  }
}

async function upsertInvitedUserProfile(input: {
  user: User
  email: string
  fullName: string | null
  source: string
  isNewAccount: boolean
}) {
  const now = new Date().toISOString()
  // Profilen delas av alla bolag. En inbjudan får bara namnge ett nytt konto som saknar namn.
  let name: { fullName?: string } = {}
  if (input.isNewAccount && input.fullName) {
    const current = await supabaseService.from('user_profiles').select('full_name').eq('id', input.user.id).maybeSingle()
    if (current.error && !isIgnorableSchemaError(current.error)) throw current.error
    if (!current.data?.full_name?.trim()) name = { fullName: input.fullName }
  }

  await upsertAuthUserProfile({
    userId: input.user.id,
    email: input.email,
    ...name,
    emailConfirmedAt: input.user.email_confirmed_at ?? undefined,
    lastInviteSentAt: now,
    lastAction: 'invite_sent',
  })

  const payload: Record<string, unknown> = {
    id: input.user.id,
    email: input.email,
    ...(name.fullName ? { full_name: name.fullName } : {}),
    updated_at: now,
  }

  const { error } = await supabaseService.from('user_profiles').upsert(payload, { onConflict: 'id' })
  if (error && !isIgnorableSchemaError(error)) throw error
}

/** Kontot skapades av en tidigare inbjudan men personen har aldrig loggat in. */
function isUnusedInvitedAccount(user: User) {
  return Boolean(user.invited_at) && !user.last_sign_in_at
}

async function createOrResolveInvitedAuthUser(input: {
  email: string
  fullName: string | null
  redirectTo: string
  sendEmail: boolean
}): Promise<{ user: User; wasCreated: boolean; emailSent: boolean }> {
  const existing = await findAuthUserByEmail(input.email)

  if (existing) {
    if (input.sendEmail) {
      const otp = await supabaseService.auth.signInWithOtp({
        email: input.email,
        options: { emailRedirectTo: input.redirectTo, shouldCreateUser: false },
      })
      if (otp.error) throw otp.error
    }
    return { user: existing, wasCreated: isUnusedInvitedAccount(existing), emailSent: input.sendEmail }
  }

  if (!input.sendEmail) {
    throw new Error('Nya användare måste få en verifierad inbjudningslänk.')
  }
  const { data, error } = await supabaseService.auth.admin.inviteUserByEmail(input.email, {
    redirectTo: input.redirectTo,
    data: { full_name: input.fullName ?? null },
  })

  if (error) throw error
  if (!data.user) throw new Error('Auth-kontot skapades inte korrekt.')

  return { user: data.user, wasCreated: true, emailSent: true }
}

export async function deliverCompanyInvitationIntent(input: {
  invitationId: string
  companyId: string
  email: string
  fullName: string | null
  token: string
  actorUserId: string | null
  source: string
  membershipRole: string
  roleKey: string
  sendEmail?: boolean
  idempotencyKey?: string
  staffOperation?: 'invite'
  channel?: 'ops' | 'staff_api'
  apiClientId?: string | null
  provisioningJobId?: string
  provisioningLeaseToken?: string
}) {
  // Resolve the immutable originating client before any Auth/email/profile write.
  const portalOrigin = await staffInvitationCallbackOrigin(input.companyId, input.invitationId)
  if (portalOrigin) {
    if (!input.provisioningJobId || !input.provisioningLeaseToken) {
      throw new ApiInputError('The leased invitation delivery is unavailable.', 'staff_tenant_delivery_not_ready', 503)
    }
    const binding = await loadInvitationCommandBinding(input.companyId, input.invitationId)
    return deliverRegisteredStaffInvitation({ companyId: input.companyId, invitationId: input.invitationId,
      clientId: String(binding.api_client_id), provisioningJobId: input.provisioningJobId, provisioningLeaseToken: input.provisioningLeaseToken })
  }
  const acceptUrl = portalOrigin ? staffInvitationAcceptUrl(portalOrigin, input.token) : buildAcceptUrl(input.token)
  const authRedirectTo = portalOrigin ? acceptUrl : `${getBaseAppUrl()}/auth/callback?next=${encodeURIComponent(`/auth/company-invite?token=${encodeURIComponent(input.token)}`)}`
  try {
    const authResult = await createOrResolveInvitedAuthUser({
      email: input.email,
      fullName: input.fullName,
      redirectTo: authRedirectTo,
      sendEmail: input.sendEmail !== false,
    })
    await upsertInvitedUserProfile({
      user: authResult.user,
      email: input.email,
      fullName: input.fullName,
      source: input.source,
      isNewAccount: authResult.wasCreated,
    })
    const { error: updateError } = await supabaseService
      .from('company_invitations')
      .update({
        invited_user_id: authResult.user.id,
        metadata: {
          invite_source: input.source,
          access_source: 'verified_auth_invitation_link',
          provider_delivery_status: authResult.emailSent ? 'sent' : 'created',
          login_ready: false,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.invitationId)
      .eq('company_id', input.companyId)
      .eq('status', 'pending')
    if (updateError) throw updateError

    const receiptSaved = await safeRecordAuthEmailEvent({
      userId: authResult.user.id,
      email: input.email,
      eventType: 'invite_sent',
      status: authResult.emailSent ? 'sent' : 'created',
      source: input.source,
      actorUserId: input.actorUserId,
      companyId: input.companyId,
      metadata: {
        invitationId: input.invitationId,
        membershipRole: input.membershipRole,
        roleKey: input.roleKey,
        existingUser: !authResult.wasCreated,
        loginReady: false,
        inviteLinkRequired: true,
      },
    })
    // Utan kvittot skulle ett nytt konto behandlas som befintligt och hoppa över lösenordssteget.
    if (!receiptSaved && authResult.wasCreated && authResult.emailSent) {
      const { error: markerError } = await supabaseService
        .from('company_invitations')
        .update({
          metadata: {
            invite_source: input.source,
            access_source: 'verified_auth_invitation_link',
            provider_delivery_status: 'sent',
            login_ready: false,
            new_account_without_receipt: authResult.user.id,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.invitationId)
        .eq('company_id', input.companyId)
        .eq('status', 'pending')
      if (markerError) console.warn('Could not mark the invited account as new', markerError)
    }
    return {
      userId: authResult.user.id,
      wasCreated: authResult.wasCreated,
      emailSent: authResult.emailSent,
      acceptUrl,
    }
  } catch (error) {
    await supabaseService
      .from('company_invitations')
      .update({
        metadata: {
          invite_source: input.source,
          access_source: 'verified_auth_invitation_link',
          provider_delivery_status: 'failed',
          provider_error: error instanceof Error ? error.message : String(error),
          login_ready: false,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.invitationId)
      .eq('company_id', input.companyId)
      .eq('status', 'pending')

    await safeRecordAuthEmailEvent({
      userId: null,
      email: input.email,
      eventType: 'invite_sent',
      status: 'failed',
      source: input.source,
      actorUserId: input.actorUserId,
      companyId: input.companyId,
      metadata: {
        invitationId: input.invitationId,
        error: error instanceof Error ? error.message : String(error),
        durableIntentRetained: true,
      },
    })
    throw error
  }
}

type EarlierInvitation = {
  id: string; token: string | null; status: string; expires_at: string | null; idempotency_key: string | null; role_key: string | null
}
const REPLACEABLE_INVITATION_STATUSES = ['pending', 'invited', 'sending', 'sent', 'delivery_uncertain', 'failed']

/**
 * Väljer nyckel när handläggaren bjuder in utan egen nyckel. Pågående utskick återanvänds, annars blir det en ny inbjudan.
 * En person har en roll i bolaget. Därför ersätts alla öppna inbjudningar till personen, även med annan roll.
 */
async function nextInvitationAttempt(companyId: string, email: string, roleKey: string, baseKey: string): Promise<
  { idempotencyKey: string; ongoing: EarlierInvitation | null; replaces: EarlierInvitation[] }> {
  const { data, error } = await tenantSelect(companyId, 'company_invitations', 'id, token, status, expires_at, idempotency_key, role_key')
    .eq('email', email)
    .order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  const earlier = (data ?? []) as unknown as EarlierInvitation[]
  const replaceable = earlier.filter((row) => REPLACEABLE_INVITATION_STATUSES.includes(row.status))
  const latest = earlier.find((row) => row.role_key === roleKey)
  if (!latest) return { idempotencyKey: baseKey, ongoing: null, replaces: replaceable }
  const open = latest.status === 'pending' && (!latest.expires_at || new Date(latest.expires_at).getTime() > Date.now())
  if (open && latest.token && latest.idempotency_key) {
    const { data: job, error: jobError } = await tenantSelect(companyId, 'company_provisioning_jobs', 'status')
      .eq('job_key', 'auth_invite').eq('idempotency_key', latest.idempotency_key).maybeSingle()
    if (jobError) throw jobError
    const status = (job as { status?: string } | null)?.status ?? ''
    if (['pending', 'processing', 'retry', 'blocked_tenant_state'].includes(status)) {
      return { idempotencyKey: latest.idempotency_key, ongoing: latest, replaces: replaceable.filter((row) => row.id !== latest.id) }
    }
  }
  return {
    idempotencyKey: `${baseKey}:after:${latest.id}`, ongoing: null, replaces: replaceable,
  }
}

/** Bara den senaste länken ska gälla. Faller steget stängs de gamla vid nästa försök. */
async function revokeReplacedInvitations(companyId: string, replaces: EarlierInvitation[]): Promise<void> {
  if (replaces.length === 0) return
  const now = new Date().toISOString()
  const { error } = await supabaseService.from('company_invitations')
    .update({ status: 'invitation_revoked', revoked_at: now, updated_at: now })
    .eq('company_id', companyId).in('id', replaces.map((row) => row.id))
    .in('status', REPLACEABLE_INVITATION_STATUSES)
  if (error) throw error
}

/** Anrop med egen nyckel kan vara en upprepning. Därför stängs bara inbjudningar som är äldre än den som svaret gäller. */
async function revokeOlderInvitations(companyId: string, email: string, invitationId: string | null): Promise<void> {
  if (!invitationId) return
  const { data, error } = await tenantSelect(companyId, 'company_invitations', 'id, token, status, expires_at, idempotency_key, role_key')
    .eq('email', email).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  const rows = (data ?? []) as unknown as EarlierInvitation[]
  const current = rows.findIndex((row) => row.id === invitationId)
  if (current < 0) return
  await revokeReplacedInvitations(companyId, rows.slice(current + 1).filter((row) => REPLACEABLE_INVITATION_STATUSES.includes(row.status)))
}

export async function provisionCompanyInvitation(input: CompanyInviteInput): Promise<CompanyInviteProvisionResult> {
  const email = normalizeEmail(input.email)
  if (!email) throw new Error('E-post saknas.')
  if (!input.actorUserId) throw new Error('Verifierad aktör krävs för tenantinbjudan.')

  const portalClient = input.channel === 'staff_api'
    ? await loadRegisteredStaffInvitationClient(input.companyId, input.apiClientId ?? '') : null
  const portalOrigin = portalClient ? registeredStaffOnboardingOrigin(portalClient, input.companyId, input.apiClientId ?? '') : null
  if (portalClient) {
    const authority = await loadStaffOnboardingAuthority(input.companyId, input.apiClientId ?? '')
    await requireStaffTenantOnboardingReady(authority)
  }

  const attempt = input.idempotencyKey ? null : await nextInvitationAttempt(input.companyId, email, input.roleKey,
    `tenant-invitation:${input.companyId}:${hashCompanyInvitationToken(`${email}:${input.roleKey}`)}`)
  if (attempt?.ongoing) {
    await revokeReplacedInvitations(input.companyId, attempt.replaces)
    return pendingInvitationResult({ invitation_id: attempt.ongoing.id, token: attempt.ongoing.token }, email, portalOrigin)
  }
  const idempotencyKey = input.idempotencyKey ?? attempt!.idempotencyKey
  const { data, error } = await supabaseService.rpc('canonical_create_tenant_invitation', {
    p_command: {
      company_id: input.companyId,
      actor_user_id: input.actorUserId,
      email,
      full_name: input.fullName ?? null,
      membership_role: input.membershipRole,
      role_key: input.roleKey,
      source: input.source,
      idempotency_key: idempotencyKey,
      ...(input.staffOperation ? { staff_operation: input.staffOperation, channel: input.channel, api_client_id: input.apiClientId ?? null } : {}),
    },
  })
  if (error) throw error
  if (attempt) await revokeReplacedInvitations(input.companyId, attempt.replaces)
  else await revokeOlderInvitations(input.companyId, email, (data as { invitation_id?: string | null } | null)?.invitation_id ?? null)
  // Provider delivery is owned exclusively by the leased provisioning worker.
  // Returning after the durable intent commits removes the race where the
  // request and cron worker could send competing, non-idempotent Auth emails.
  return pendingInvitationResult(data, email, portalOrigin)
}

function isInvitationExpired(invitation: Pick<CompanyInvitationRow, 'expires_at'>): boolean {
  const expiresAt = invitation.expires_at ? new Date(invitation.expires_at).getTime() : null
  return expiresAt !== null && expiresAt < Date.now()
}

export async function getCompanyInvitationByToken(token: string): Promise<CompanyInvitationRow | null> {
  const hash = hashCompanyInvitationToken(token)
  const { data, error } = await supabaseService
    .from('company_invitations')
    .select('id, company_id, email, full_name, membership_role, role_key, status, invited_user_id, expires_at, metadata')
    .eq('accept_token_hash', hash)
    .maybeSingle()

  if (error) {
    if (isIgnorableSchemaError(error)) return null
    throw error
  }

  if (!data) return null

  let companyName: string | null = null
  try {
    const { data: company } = await supabaseService
      .from('companies')
      .select('name')
      .eq('id', (data as { company_id: string }).company_id)
      .maybeSingle()
    companyName = typeof company?.name === 'string' ? company.name : null
  } catch {
    companyName = null
  }

  const invitation = data as unknown as CompanyInvitationRow
  return {
    ...invitation,
    // Ingen skriver om statusen när tiden går ut. Sidan och mottagandet ska ändå ge samma besked.
    status: invitation.status === 'pending' && isInvitationExpired(invitation) ? 'expired' : invitation.status,
    company_name: companyName,
  }
}

// This delivery receipt is server-written and has no permissive client RLS policies.
// Only exact persisted delivery provenance can offer initial password setup;
// user metadata, query/form flags and Auth password-column presence confer none.
async function isNewCompanyInvitationAccount(invitation: CompanyInvitationRow, user: User): Promise<boolean> {
  const { data, error } = await tenantSelect(invitation.company_id, 'auth_email_events', 'metadata')
    .eq('user_id', user.id).eq('email', normalizeEmail(user.email))
    .eq('event_type', 'invite_sent').eq('status', 'sent')
    .eq('metadata->>invitationId', invitation.id)
    .eq('metadata->>existingUser', 'false').eq('metadata->>inviteLinkRequired', 'true')
    .maybeSingle()
  if (error) throw error
  if (!data && invitation.invited_user_id === user.id &&
      invitation.metadata?.new_account_without_receipt === user.id) return true
  const metadata = (data as { metadata?: Record<string, unknown> } | null)?.metadata
  return metadata?.existingUser === false && metadata.inviteLinkRequired === true
}

export async function acceptCompanyInvitationByToken(token: string) {
  const invitation = await getCompanyInvitationByToken(token)
  if (!invitation) throw new Error('Inbjudningslänken är ogiltig eller saknar aktiv token.')
  const binding = await loadInvitationCommandBinding(invitation.company_id, invitation.id)
  if (isIndependentStaffInvitation(binding)) {
    throw new ApiInputError('Den här personalinbjudan måste accepteras i den egna supportportalen.', 'staff_invitation_requires_independent_portal', 403)
  }

  const email = normalizeEmail(invitation.email)
  const supabase = await createSupabaseServerClient()
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError || !auth.user) throw new Error('Logga in via den verifierade inbjudningslänken innan du accepterar.')
  if (normalizeEmail(auth.user.email) !== email) {
    throw new Error('Den inloggade användaren matchar inte inbjudans e-postadress.')
  }
  if (invitation.invited_user_id && invitation.invited_user_id !== auth.user.id) {
    throw new Error('Den inloggade användaren matchar inte inbjudans Auth-identitet.')
  }

  if (invitation.status === 'accepted') {
    return {
      email,
      companyId: invitation.company_id,
      companyName: invitation.company_name ?? null,
      passwordSetupRequired: false,
    }
  }

  if (invitation.status === 'expired') throw new Error('Inbjudan har gått ut. Be administratören skicka en ny inbjudan.')
  if (invitation.status !== 'pending') throw new Error('Inbjudan är återkallad eller inte längre giltig.')

  const authUser = auth.user
  const passwordSetupRequired = await isNewCompanyInvitationAccount(invitation, authUser)

  await acceptCompanyInvitationAccess({
    companyId: invitation.company_id,
    invitationId: invitation.id,
    userId: authUser.id,
    email,
    idempotencyKey: `tenant-invitation-accept:${invitation.company_id}:${invitation.id}:${authUser.id}`,
  })

  // Åtkomsten är redan sparad. Ett loggfel får inte leda den nya användaren förbi lösenordssteget.
  await safeRecordAuthEmailEvent({
    userId: authUser.id,
    email,
    eventType: 'company_invitation_accepted',
    status: 'accepted',
    source: 'company_invite_token',
    companyId: invitation.company_id,
  })

  return {
    email,
    companyId: invitation.company_id,
    companyName: invitation.company_name ?? null,
    passwordSetupRequired,
  }
}
