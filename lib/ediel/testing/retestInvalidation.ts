import { supabaseService } from '@/lib/supabase/service'

function isSchemaCompatibilityError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return (
    maybe?.code === '42P01' ||
    maybe?.code === '42703' ||
    maybe?.code === 'PGRST204' ||
    maybe?.code === 'PGRST205' ||
    /does not exist|schema cache|column/i.test(maybe?.message ?? '')
  )
}

// NY.68: Under test följer av ändrat ombud, Ediel-adress, id i UNB, system eller version. De ändringarna
// ser databasen själv, i triggrarna på bolagets uppgifter. En ny subadress på en rutt eller i avsändarinställningen
// är en sådan ändring och räknas där. Att rutten eller ett certifikat bara sparas är det inte. Det loggas här,
// men tar inte bort ett godkännande.
const LOGGED_ONLY: ReadonlySet<string> = new Set(['route_change', 'certificate_change'])

export async function invalidateEdielAgtReadiness(input: {
  companyId: string
  actorRole?: string | null
  messageFamily?: string | null
  sourceType: 'route_change' | 'certificate_change' | 'actor_change' | 'security_policy_change' | 'edi_system_change' | 'ombud_status_change' | string
  sourceId?: string | null
  reason: string
  actorUserId?: string | null
}) {
  const loggedOnly = LOGGED_ONLY.has(input.sourceType)
  if (!loggedOnly) {
    let query = supabaseService
      .from('ediel_agt_readiness')
      .update({
        needs_retest: true,
        retest_reason: input.reason,
        invalidated_at: new Date().toISOString(),
        invalidated_by: input.actorUserId ?? null,
        invalidation_source: input.sourceType,
        updated_by: input.actorUserId ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('company_id', input.companyId)

    if (input.actorRole) query = query.eq('actor_role', input.actorRole)
    if (input.messageFamily) query = query.eq('message_family', input.messageFamily)

    const { error } = await query
    if (error && !isSchemaCompatibilityError(error)) throw error
  }

  const { error: eventError } = await supabaseService
    .from('ediel_retest_invalidations')
    .insert({
      company_id: input.companyId,
      actor_role: input.actorRole ?? null,
      message_family: input.messageFamily ?? null,
      source_type: input.sourceType,
      source_id: input.sourceId ?? null,
      reason: input.reason,
      created_by: input.actorUserId ?? null,
    })

  if (eventError && !isSchemaCompatibilityError(eventError)) throw eventError

  await supabaseService
    .from('audit_logs')
    .insert({
      company_id: input.companyId,
      entity_type: 'ediel_agt_readiness',
      entity_id: input.sourceId ?? input.companyId,
      action: loggedOnly ? 'ediel_agt_configuration_changed' : 'ediel_agt_retest_required',
      metadata: {
        actorRole: input.actorRole ?? null,
        messageFamily: input.messageFamily ?? null,
        sourceType: input.sourceType,
        sourceId: input.sourceId ?? null,
        reason: input.reason,
      },
      actor_user_id: input.actorUserId ?? null,
    })
    .then(({ error: auditError }) => {
      if (auditError && !isSchemaCompatibilityError(auditError)) throw auditError
    })
}
