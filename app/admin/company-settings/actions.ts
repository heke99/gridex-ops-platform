'use server'

import { assertCompanyRoleChangeAllowed } from '@/lib/tenant/roleChangeGuard'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { isPlatformAdminContext, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { getCompanyById } from '@/lib/tenant/governance'
import { getCompanyProductionStatus } from '@/lib/tenant/companyProductionStatus'
import {
  changeStaffRole,
  disableStaff,
  reactivateStaff,
  StaffCommandError,
  validateStaffRoleAssignment,
  type StaffCommandContext,
} from '@/lib/tenant/staffCommands'
import { COMPANY_OWNER_ROLE_OPTION, LAST_COMPANY_OWNER_MESSAGE, resolveCanonicalCompanyAccessRole } from '@/lib/tenant/companyUserRoles'
import {
  normalizeCountryCode,
  normalizeEmail as normalizeLegalEmail,
  normalizePostalCode,
  normalizeSwedishOrganizationNumber,
  normalizeUrl,
} from '@/lib/legal/tenantLegalProfile'
import { updateCompanyAndRebuildLegalProfile } from '@/lib/tenant/companyLegalProfile'
import { isSystemAccountUserId } from '@/lib/auth/systemAccountGuard'
import { toSafeCompanyProfileError } from '@/lib/errors/safeActionErrors'
import { userFacingMessage } from '@/lib/http/userMessage'

export type CompanySettingsActionState = {
  ok: boolean
  message: string
}

function normalizeText(value: FormDataEntryValue | null) {
  return String(value ?? '').trim()
}

function normalizeEmail(value: FormDataEntryValue | null) {
  return normalizeText(value).toLowerCase()
}

function optionalText(value: FormDataEntryValue | null): string | null {
  return normalizeText(value) || null
}

function optionalLegalEmail(value: FormDataEntryValue | null, label: string): string | null {
  return normalizeLegalEmail(normalizeText(value), label) || null
}

function optionalCountryCode(
  value: FormDataEntryValue | null,
): string | null {
  const raw = normalizeText(value)
  return raw ? normalizeCountryCode(raw) : null
}

function optionalPostalCode(
  value: FormDataEntryValue | null,
  countryCode: string,
  label: string,
): string | null {
  return normalizePostalCode(normalizeText(value), countryCode, label) || null
}

function normalizeUpper(value: FormDataEntryValue | null) {
  const text = normalizeText(value)
  return text ? text.toUpperCase() : null
}

function normalizeCustomerNumberPrefix(value: FormDataEntryValue | null): string | null {
  const prefix = normalizeText(value).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!prefix) return null
  if (!/^[A-Z0-9]{2,12}$/.test(prefix)) {
    throw new Error('Kundnummerprefix måste vara 2–12 tecken och bara innehålla A–Z eller 0–9.')
  }
  return prefix
}

function normalizeEnvironment(value: FormDataEntryValue | null) {
  return normalizeText(value) === 'production' ? 'production' : 'test'
}

function normalizeHexColor(value: FormDataEntryValue | null) {
  const text = normalizeText(value)
  if (!text) return null
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toUpperCase() : text
}

async function assertCanManageCompany(companyId: string) {
  return requireCompanyScopedActionAccess(companyId, { anyOf: ['tenants.invite', 'users.write'] })
}

export async function updateCompanySettingsAction(
  _prevState: CompanySettingsActionState,
  formData: FormData
): Promise<CompanySettingsActionState> {
  const companyId = normalizeText(formData.get('company_id'))
  try {
    if (!companyId) return { ok: false, message: 'Bolag saknas.' }

    const admin = await assertCanManageCompany(companyId)
    const [currentCompany, productionStatus] = await Promise.all([
      getCompanyById(companyId),
      getCompanyProductionStatus(companyId),
    ])
    if (!currentCompany) return { ok: false, message: 'Bolaget hittades inte.' }

    const name = normalizeText(formData.get('name'))
    if (!name) return { ok: false, message: 'Bolagsnamn krävs.' }

    const customerNumberPrefix = normalizeCustomerNumberPrefix(formData.get('customer_number_prefix'))
    const requestedOperatingEnvironment = normalizeEnvironment(formData.get('operating_environment'))
    const isLiveApproved = productionStatus?.productionApproved === true
    if (requestedOperatingEnvironment === 'production' && !isLiveApproved) {
      return { ok: false, message: 'Produktion kan bara aktiveras via superadmin go-live efter godkända tester, production route och live-godkännande.' }
    }
    const operatingEnvironment = isLiveApproved ? requestedOperatingEnvironment : 'test'

    if (customerNumberPrefix !== (currentCompany.customer_number_prefix ?? null)) {
      const { count, error: customerCountError } = await supabaseService
        .from('customers')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', companyId)
        .not('customer_number', 'is', null)
      if (customerCountError) throw customerCountError
      if ((count ?? 0) > 0) {
        return { ok: false, message: 'Kundnummerprefix kan inte ändras efter att bolaget har fått kundnummer. Skapa ett nytt prefix bara innan första kunden.' }
      }
    }

    const countryCode = normalizeCountryCode(normalizeText(formData.get('country_code')))
    const complaintsCountryCode = optionalCountryCode(formData.get('complaints_country_code'))
    const dataProtectionCountryCode = optionalCountryCode(formData.get('data_protection_country_code'))
    const billingCountryCode = optionalCountryCode(formData.get('billing_country_code'))
    const supportEmail = optionalLegalEmail(formData.get('support_email'), 'Kundservice: e-post')
    const billingContactEmail = optionalLegalEmail(formData.get('billing_contact_email'), 'Fakturering: e-post')
    const branding = {
      display_name: optionalText(formData.get('branding_display_name')),
      logo_url: optionalText(formData.get('branding_logo_url')),
      primary_color: normalizeHexColor(formData.get('branding_primary_color')),
      support_email: supportEmail,
      billing_email: billingContactEmail,
      sender_email: optionalLegalEmail(formData.get('branding_sender_email'), 'Avsändare: e-post'),
      customer_portal_name: optionalText(formData.get('branding_customer_portal_name')),
    }

    const result = await updateCompanyAndRebuildLegalProfile({
      companyId,
      actorUserId: admin.userId,
      values: {
        name,
        legal_name: optionalText(formData.get('legal_name')),
        org_number: normalizeSwedishOrganizationNumber(normalizeText(formData.get('org_number'))) || null,
        vat_number: optionalText(formData.get('vat_number')),
        customer_number_prefix: customerNumberPrefix,
        primary_contact_name: optionalText(formData.get('primary_contact_name')),
        primary_contact_email: optionalLegalEmail(formData.get('primary_contact_email'), 'Primär kontakt: e-post'),
        phone: optionalText(formData.get('phone')),
        website: normalizeUrl(normalizeText(formData.get('website')), 'Webbplats') || null,
        support_email: supportEmail,
        customer_service_hours: optionalText(formData.get('customer_service_hours')),
        address_line_1: optionalText(formData.get('address_line_1')),
        address_line_2: optionalText(formData.get('address_line_2')),
        postal_code: optionalPostalCode(formData.get('postal_code'), countryCode, 'Postnummer'),
        city: optionalText(formData.get('city')),
        country_code: countryCode,
        complaints_contact_name: optionalText(formData.get('complaints_contact_name')),
        complaints_email: optionalLegalEmail(formData.get('complaints_email'), 'Klagomål: e-post'),
        complaints_phone: optionalText(formData.get('complaints_phone')),
        complaints_address_line_1: optionalText(formData.get('complaints_address_line_1')),
        complaints_address_line_2: optionalText(formData.get('complaints_address_line_2')),
        complaints_postal_code: optionalPostalCode(formData.get('complaints_postal_code'), complaintsCountryCode ?? countryCode, 'Klagomål: postnummer'),
        complaints_city: optionalText(formData.get('complaints_city')),
        complaints_country_code: complaintsCountryCode,
        complaints_description: optionalText(formData.get('complaints_description')),
        data_protection_contact_name: optionalText(formData.get('data_protection_contact_name')),
        data_protection_email: optionalLegalEmail(formData.get('data_protection_email'), 'Dataskydd: e-post'),
        data_protection_phone: optionalText(formData.get('data_protection_phone')),
        data_protection_address_line_1: optionalText(formData.get('data_protection_address_line_1')),
        data_protection_address_line_2: optionalText(formData.get('data_protection_address_line_2')),
        data_protection_postal_code: optionalPostalCode(formData.get('data_protection_postal_code'), dataProtectionCountryCode ?? countryCode, 'Dataskydd: postnummer'),
        data_protection_city: optionalText(formData.get('data_protection_city')),
        data_protection_country_code: dataProtectionCountryCode,
        billing_contact_email: billingContactEmail,
        billing_contact_phone: optionalText(formData.get('billing_contact_phone')),
        billing_address_line_1: optionalText(formData.get('billing_address_line_1')),
        billing_address_line_2: optionalText(formData.get('billing_address_line_2')),
        billing_postal_code: optionalPostalCode(formData.get('billing_postal_code'), billingCountryCode ?? countryCode, 'Fakturering: postnummer'),
        billing_city: optionalText(formData.get('billing_city')),
        billing_country_code: billingCountryCode,
        billing_terms_summary: optionalText(formData.get('billing_terms_summary')),
        // The Ediel market identity drives routing and go-live; only the platform changes it.
        ...(isPlatformAdminContext(admin)
          ? {
              ediel_id: normalizeUpper(formData.get('ediel_id')),
              actor_role: normalizeUpper(formData.get('actor_role')),
              sender_sub_address: normalizeUpper(formData.get('sender_sub_address')),
              ediel_mailbox: optionalText(formData.get('ediel_mailbox')),
            }
          : {}),
        operating_environment: operatingEnvironment,
        branding,
      },
    })

    await logAdminActionAndUsage({
      companyId,
      actorUserId: admin.userId,
      entityType: 'company',
      entityId: companyId,
      action: 'company_settings_updated',
      label: 'Bolagsinställningar och juridikprofil synkroniserade',
      oldValues: {
        name: currentCompany.name,
        org_number: currentCompany.org_number ?? null,
        customer_number_prefix: currentCompany.customer_number_prefix ?? null,
        operating_environment: currentCompany.operating_environment ?? null,
      },
      newValues: {
        name,
        customer_number_prefix: customerNumberPrefix,
        operating_environment: operatingEnvironment,
        legal_profile_status: result.completeness_status,
        legal_profile_missing_fields: result.missing_fields,
      },
      source: 'company_settings',
    }).catch(() => undefined)

    revalidatePath('/admin/company-settings')
    revalidatePath('/admin/companies')
    revalidatePath(`/admin/companies/${companyId}`)
    revalidatePath('/admin/contracts')
    revalidatePath('/api/v1/website/public-contracts')

    const missing = result.missing_field_details.map((item) => item.label).join(', ')
    return {
      ok: true,
      message: missing
        ? `Bolagsinställningarna sparades. Juridikprofilen saknar fortfarande: ${missing}.`
        : 'Bolagsinställningarna sparades och juridikprofilen synkroniserades.',
    }
  } catch (error) {
    return {
      ok: false,
      message: toSafeCompanyProfileError(error, { action: 'update_company_settings', companyId: companyId || null }),
    }
  }
}

export async function updateCompanyResponsibleUserAction(
  _prevState: CompanySettingsActionState,
  formData: FormData
): Promise<CompanySettingsActionState> {
  try {
    const companyId = normalizeText(formData.get('company_id'))
    const userId = normalizeText(formData.get('user_id'))
    const email = normalizeEmail(formData.get('email'))
    const fullName = normalizeText(formData.get('full_name')) || null
    const requestedRoleKey = normalizeText(formData.get('role_key')) || 'company_admin'
    // N9: the owner is appointed and replaced on the platform's user page. Here an owner only
    // keeps the role; without this the form would silently ask for company administrator instead.
    const role = requestedRoleKey === COMPANY_OWNER_ROLE_OPTION.value
      ? null
      : resolveCanonicalCompanyAccessRole(requestedRoleKey)

    if (!companyId) return { ok: false, message: 'Bolag saknas.' }
    if (!userId) return { ok: false, message: 'Användare saknas.' }
    if (!email) return { ok: false, message: 'E-post krävs.' }
    // Granting roles and changing a member's login e-mail needs users.write;
    // tenants.invite alone only allows inviting.
    const admin = await requireCompanyScopedActionAccess(companyId, { anyOf: ['users.write'] })
    const staffContext: StaffCommandContext = {
      companyId, actorUserId: admin.userId, permissions: admin.permissions,
      channel: 'ops', actorIsPlatformAdmin: isPlatformAdminContext(admin),
    }
    // Efter behörighetskontrollen: systemkonton besvaras som en icke kopplad användare.
    if (await isSystemAccountUserId(userId)) return { ok: false, message: 'Användaren är inte kopplad till bolaget.' }
    if (role) {
      validateStaffRoleAssignment(staffContext, role.roleKey)
      await assertCompanyRoleChangeAllowed({
        companyId,
        actorUserId: admin.userId,
        actorIsPlatformAdmin: isPlatformAdminContext(admin),
        targetUserId: userId,
        nextMembershipRole: role.membershipRole,
      })
    }

    const { data: membership, error: membershipLookupError } = await supabaseService
      .from('company_memberships')
      .select('id, company_id, user_id, membership_role')
      .eq('company_id', companyId)
      .eq('user_id', userId)
      .maybeSingle()

    if (membershipLookupError) throw membershipLookupError
    if (!membership) return { ok: false, message: 'Användaren är inte kopplad till bolaget.' }

    if (!role && membership.membership_role !== COMPANY_OWNER_ROLE_OPTION.value) {
      return { ok: false, message: 'En ägare utses av Gridex. Ingenting har ändrats.' }
    }
    if (!role && !isPlatformAdminContext(admin)) {
      return { ok: false, message: 'Uppgifterna för en ägare ändras av Gridex support.' }
    }

    const { data: authUser, error: authLookupError } = await supabaseService.auth.admin.getUserById(userId)
    if (authLookupError) throw authLookupError

    // The form has no phone field; keep the stored value unless one is sent.
    const phone = formData.has('phone')
      ? normalizeText(formData.get('phone')) || null
      : ((authUser.user?.user_metadata?.phone as string | undefined) ?? null)

    const updatePayload: Parameters<typeof supabaseService.auth.admin.updateUserById>[1] = {
      user_metadata: {
        ...(authUser.user?.user_metadata ?? {}),
        full_name: fullName,
        phone,
      },
    }

    if ((authUser.user?.email ?? '').toLowerCase() !== email) {
      // Auth users are global across tenants: changing a login e-mail from a
      // tenant would let one tenant take over an account shared with others.
      if (!isPlatformAdminContext(admin)) {
        return { ok: false, message: 'Inloggningsadressen kan bara ändras av användaren själv eller av Gridex support.' }
      }
      updatePayload.email = email
      updatePayload.email_confirm = false
    }

    // Commit the authorized role command before privileged Auth/profile side effects.
    if (role) await changeStaffRole(staffContext, { userId, roleKey: role.roleKey })

    const { error: authUpdateError } = await supabaseService.auth.admin.updateUserById(userId, updatePayload)
    if (authUpdateError) throw authUpdateError

    const { error: profileError } = await supabaseService.from('user_profiles').upsert(
      {
        id: userId,
        email,
        full_name: fullName,
        phone,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    )

    if (profileError && !['42P01', '42703', 'PGRST205'].includes(profileError.code ?? '')) throw profileError

    revalidatePath('/admin/company-settings')
    revalidatePath(`/admin/companies/${companyId}/users`)
    revalidatePath('/admin/users')

    return { ok: true, message: 'Bolagsansvarig/användaruppgifter uppdaterades.' }
  } catch (error) {
    return { ok: false, message: userFacingMessage(error, { fallback: 'Användaren kunde inte uppdateras.', context: 'admin-company-settings' }) }
  }
}

const DISABLE_REASON_MAX_LENGTH = 500
const NO_USER_ACCESS_MESSAGE = 'Du har inte behörighet att ändra användare i det här bolaget.'
const USER_NOT_LINKED_MESSAGE = 'Användaren är inte kopplad till bolaget.'

/** Kända nekanden från personalkommandot, i klartext utan tekniska koder. */
const STAFF_ACCESS_MESSAGES: Record<string, string> = {
  staff_self_disable_forbidden: 'Du kan inte stänga av dig själv. Be en annan administratör om hjälp.',
  staff_last_admin_required: 'Bolaget måste ha minst en aktiv administratör. Utse en ny administratör innan du stänger av den här användaren.',
  staff_system_account_protected: USER_NOT_LINKED_MESSAGE,
  staff_user_not_found: USER_NOT_LINKED_MESSAGE,
  staff_permission_denied: NO_USER_ACCESS_MESSAGE,
  staff_company_not_operational: 'Bolaget är pausat just nu. Användare kan inte ändras förrän bolaget är aktivt igen.',
  staff_invalid_user_state: 'Användaren kan inte ändras i sitt nuvarande läge.',
}

/** Nekanden som databasen skickar som text; texten visas aldrig för användaren. */
const STAFF_ACCESS_DATABASE_MESSAGES: Array<[string, string]> = [
  ['only_owner_or_platform_admin_can_modify_owner', 'Bara bolagets ägare kan stänga av eller återaktivera en ägare.'],
  ['last_active_owner_cannot_be_removed_or_downgraded', STAFF_ACCESS_MESSAGES.staff_last_admin_required],
  ['last_functioning_owner_cannot_be_removed_or_downgraded', STAFF_ACCESS_MESSAGES.staff_last_admin_required],
  ['actor_not_authorized_for_tenant_user_management', NO_USER_ACCESS_MESSAGE],
  ['tenant_state_blocks_user_management', STAFF_ACCESS_MESSAGES.staff_company_not_operational],
  ['target_auth_user_missing_or_inactive', 'Användarens inloggning är inte aktiv. Kontakta Gridex support.'],
  ['target_user_profile_missing_or_inactive', 'Användarens inloggning är inte aktiv. Kontakta Gridex support.'],
]

function staffAccessErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof StaffCommandError && error.message === LAST_COMPANY_OWNER_MESSAGE) return LAST_COMPANY_OWNER_MESSAGE
  if (error instanceof StaffCommandError && STAFF_ACCESS_MESSAGES[error.code]) {
    return STAFF_ACCESS_MESSAGES[error.code]
  }
  const raw = (error as { message?: unknown } | null)?.message
  if (typeof raw === 'string') {
    const match = STAFF_ACCESS_DATABASE_MESSAGES.find(([needle]) => raw.includes(needle))
    if (match) return match[1]
  }
  return fallback
}

type CompanyUserAccessInput =
  | { kind: 'refused'; state: CompanySettingsActionState }
  | { kind: 'ready'; companyId: string; userId: string; staffContext: StaffCommandContext }

/**
 * Gemensam kontroll för att stänga av och återaktivera: behörighet i valt bolag,
 * samma bolag som behörigheten gäller, giltig användare och skydd för systemkonton.
 */
async function resolveCompanyUserAccessInput(formData: FormData): Promise<CompanyUserAccessInput> {
  const companyId = normalizeText(formData.get('company_id'))
  if (!companyId) return { kind: 'refused', state: { ok: false, message: 'Bolag saknas.' } }

  let admin: Awaited<ReturnType<typeof requireCompanyScopedActionAccess>>
  try {
    admin = await requireCompanyScopedActionAccess(companyId, { anyOf: ['users.write'] })
  } catch (error) {
    unstable_rethrow(error)
    return { kind: 'refused', state: { ok: false, message: NO_USER_ACCESS_MESSAGE } }
  }

  const actorIsPlatformAdmin = isPlatformAdminContext(admin)
  // Behörigheterna gäller det valda bolaget. Ett annat bolag i formuläret godtas inte.
  if (!actorIsPlatformAdmin && admin.companyId !== companyId) {
    return { kind: 'refused', state: { ok: false, message: NO_USER_ACCESS_MESSAGE } }
  }

  const parsedUserId = z.string().uuid().safeParse(normalizeText(formData.get('user_id')))
  if (!parsedUserId.success) return { kind: 'refused', state: { ok: false, message: USER_NOT_LINKED_MESSAGE } }
  const userId = parsedUserId.data

  // Efter behörighetskontrollen: systemkonton besvaras som en icke kopplad användare.
  let systemAccount = true
  try {
    systemAccount = await isSystemAccountUserId(userId)
  } catch {
    return { kind: 'refused', state: { ok: false, message: 'Användaren kunde inte kontrolleras. Försök igen.' } }
  }
  if (systemAccount) return { kind: 'refused', state: { ok: false, message: USER_NOT_LINKED_MESSAGE } }

  return {
    kind: 'ready',
    companyId,
    userId,
    staffContext: {
      companyId,
      actorUserId: admin.userId,
      permissions: admin.permissions,
      channel: 'ops',
      actorIsPlatformAdmin,
    },
  }
}

function revalidateCompanyUserPaths(companyId: string) {
  revalidatePath('/admin/company-settings')
  revalidatePath(`/admin/companies/${companyId}/users`)
  revalidatePath('/admin/users')
}

export async function disableCompanyUserAction(
  _prevState: CompanySettingsActionState,
  formData: FormData
): Promise<CompanySettingsActionState> {
  const fallback = 'Användaren kunde inte stängas av. Försök igen eller kontakta Gridex support.'
  try {
    const input = await resolveCompanyUserAccessInput(formData)
    if (input.kind === 'refused') return input.state

    const reason = normalizeText(formData.get('reason'))
    if (!reason) return { ok: false, message: 'Skriv varför användaren stängs av.' }
    if (reason.length > DISABLE_REASON_MAX_LENGTH) {
      return { ok: false, message: `Anledningen får vara högst ${DISABLE_REASON_MAX_LENGTH} tecken.` }
    }

    await disableStaff(input.staffContext, { userId: input.userId, reason })
    revalidateCompanyUserPaths(input.companyId)
    return { ok: true, message: 'Användaren är avstängd och kan inte längre logga in i bolaget. Historiken finns kvar.' }
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false, message: staffAccessErrorMessage(error, fallback) }
  }
}

export async function reactivateCompanyUserAction(
  _prevState: CompanySettingsActionState,
  formData: FormData
): Promise<CompanySettingsActionState> {
  const fallback = 'Användaren kunde inte återaktiveras. Försök igen eller kontakta Gridex support.'
  try {
    const input = await resolveCompanyUserAccessInput(formData)
    if (input.kind === 'refused') return input.state

    await reactivateStaff(input.staffContext, { userId: input.userId })
    revalidateCompanyUserPaths(input.companyId)
    return { ok: true, message: 'Användaren är återaktiverad och kan logga in i bolaget igen.' }
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false, message: staffAccessErrorMessage(error, fallback) }
  }
}
