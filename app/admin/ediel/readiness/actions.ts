'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { canPrepareActorTest } from '@/lib/tenant/governance'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'
import { recordSystemClockHealth } from '@/lib/ediel/operations/runtimeHealth'

function stringValue(formData: FormData, key: string): string | null {
  const value = formData.get(key)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function boolValue(formData: FormData, key: string): boolean {
  const value = formData.get(key)
  return typeof value === 'string' && ['true', 'on', '1'].includes(value.toLowerCase())
}

export async function saveAgtReadinessAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  const companyId = stringValue(formData, 'companyId')
  const actorRole = stringValue(formData, 'actorRole')
  const messageFamily = stringValue(formData, 'messageFamily')

  if (!companyId) throw new Error('Välj bolag.')
  if (!actorRole || !['supplier', 'esco'].includes(actorRole)) throw new Error('Välj bolagets aktörsroll.')

  if (messageFamily !== 'PRODAT' && messageFamily !== 'UTILTS') throw new Error('Välj en giltig meddelandetyp.')

  const approvalVersion = stringValue(formData, 'currentApprovalVersion')
  const allConfirmed = [
    boolValue(formData, 'testResourceConfirmed'),
    boolValue(formData, 'edielPortalLoginConfirmed'),
    boolValue(formData, 'applicationSystemSelected'),
    boolValue(formData, 'ediSystemSelected'),
  ].every(Boolean)
  if (allConfirmed && !approvalVersion) throw new Error('Fyll i vilken godkännandeversion som gäller i Edielportalen. Utan den kan bolaget inte markeras som klart.')
  if (approvalVersion && !/^(?=.*\d)[\p{L}\d][\p{L}\d ._/()-]{0,39}$/u.test(approvalVersion)) throw new Error('Godkännandeversionen ska vara den beteckning som står i Edielportalen, till exempel 2026A eller 1.0.')
  if (!await canPrepareActorTest(companyId)) throw new Error('Det här bolaget kan inte förbereda aktörstest nu. Kontrollera bolagets status i bolagslistan.')
  const now = new Date().toISOString()
  const { data: role, error: roleError } = await tenantSelect(companyId, 'tenant_actor_roles', 'id')
    .eq('environment', 'production')
    .eq('role_code', actorRole === 'supplier' ? 'electricity_supplier' : 'energy_service_company')
    .lte('valid_from', now)
    .or(`valid_to.is.null,valid_to.gt.${now}`)
    .limit(1).maybeSingle()
  if (roleError) throw new Error(adminProblem('GX-EDIEL-F105', 'Det gick inte att kontrollera bolagets roll. Ladda om sidan och försök igen.', 'access'))
  if (!role) throw new Error('Bolaget saknar den valda rollen. Kontrollera bolagets uppgifter.')

  const readinessStatus = allConfirmed ? 'portal_ready' : 'not_ready'

  const { error } = await supabaseService
    .from('ediel_agt_readiness')
    .upsert({
      company_id: companyId,
      actor_role: actorRole,
      message_family: messageFamily,
      test_resource_name: stringValue(formData, 'testResourceName'),
      test_resource_email: stringValue(formData, 'testResourceEmail'),
      test_resource_confirmed: boolValue(formData, 'testResourceConfirmed'),
      ediel_portal_login_confirmed: boolValue(formData, 'edielPortalLoginConfirmed'),
      application_system_selected: boolValue(formData, 'applicationSystemSelected'),
      edi_system_selected: boolValue(formData, 'ediSystemSelected'),
      current_approval_version: approvalVersion,
      readiness_status: readinessStatus,
      // NY.68: formuläret häver aldrig Under test. Det gör bara ett nytt bevis som en superadmin har godkänt.
      last_checked_at: new Date().toISOString(),
      last_checked_by: context.userId,
      updated_by: context.userId,
      readiness_snapshot: {
        source: 'admin_ediel_readiness',
        savedBy: context.userId,
        savedAt: new Date().toISOString(),
      },
    }, {
      onConflict: 'company_id,actor_role,message_family',
    })

  if (error) throw new Error('Det gick inte att bekräfta att förberedelserna sparades. Ladda om sidan och kontrollera statusen.', { cause: error })
  revalidatePath('/admin/ediel/readiness')
  revalidatePath('/admin/ediel/test-center')
}

export async function runEdielClockHealthCheckAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess()
  await recordSystemClockHealth({
    companyId: stringValue(formData, 'companyId'),
    environmentType: stringValue(formData, 'environmentType') ?? 'production',
    referenceTimestamp: stringValue(formData, 'referenceTimestamp'),
    actorUserId: context.userId,
  })
  revalidatePath('/admin/ediel/readiness')
  revalidatePath('/admin/ediel/control-tower')
}
