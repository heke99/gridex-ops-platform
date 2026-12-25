// Native SQL access and the persisted-ACK fixture for scripts/ediel-utilts-consumption-native.test.ts
// (split out to keep the test under the source line budget; behaviour unchanged).
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { EdielMessageRow } from '@/lib/ediel/types'

export const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
export const lit = (value: unknown) => value === null ? 'NULL' : "'" + String(typeof value === 'object' ? JSON.stringify(value) : value).replaceAll("'", "''") + "'"
export function sql<T = unknown>(input: string, maxBuffer = 2000000): T {   if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('native_local_only')
  const result = execFileSync('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', timeout: 10000, maxBuffer }).trim()
  // Unwrapped PostgreSQL booleans use t/f in unaligned text output. JSONB
  // booleans already use true/false; keep every other result strict JSON.
  if (result === 't' || result === 'f') return (result === 't') as T
  return result ? JSON.parse(result) as T : undefined as T
}
// The mocked ACK creation must leave what createCanonicalAckMessage leaves: a
// persisted outbound ediel_messages row in the source's company/environment,
// related to the source (the finalizer binds its response id to that row). The
// row is inserted through the real contract triggers with the canonical outbound
// rule-pack evidence, a route and a route profile of the source company; it
// carries no payload. A technical CONTRL never reaches the finalizer and keeps
// the plain mock result. Like the kernel, the row takes the draft's
// transaction_reference and ackScope/relatedTransactionReference, so separate
// transaction-scoped ACKs of one source stay separate rows (ux_ediel_ack_related)
// and a retry of the same source transaction reuses its own row, as the kernel's
// relatedTransactionReference replay does.
type AckDraft = { transactionReference?: string | null; parsedPayload?: Record<string, unknown> | null }
export type AckCall = { sourceMessage: EdielMessageRow; ackFamily: string; outcome?: string; ackScope?: string; draft?: AckDraft }
export function persistAckRow(call: AckCall): { id: string } {
  const { sourceMessage, ackFamily } = call
  if (ackFamily === 'CONTRL') return { id: sourceMessage.id }
  const family = ackFamily === 'UTILTS_ERR' ? 'UTILTS' : ackFamily
  const parsed = call.draft?.parsedPayload ?? {}
  const scope = call.ackScope ?? (typeof parsed.ackScope === 'string' ? parsed.ackScope : 'message')
  const related = typeof parsed.relatedTransactionReference === 'string' ? parsed.relatedTransactionReference : null
  const transactionReference = call.draft?.transactionReference ?? related
  if (scope === 'transaction') {
    const existing = sql<string | null>(`SELECT to_jsonb(id) FROM public.ediel_messages WHERE related_message_id=${lit(sourceMessage.id)} AND direction='outbound'
      AND message_family=${lit(family)} AND parsed_payload->>'relatedTransactionReference' IS NOT DISTINCT FROM ${lit(related)} AND coalesce(ack_outcome,'')=${lit(call.outcome ?? '')}
      AND status NOT IN ('cancelled','failed') AND parsed_payload->>'ackScope'='transaction' LIMIT 1;`)
    if (existing) return { id: existing }
  } else {
    // The outbound ACK scope index admits one live ACK per source/family/outcome; a retry reuses it as production does.
    const existing = sql<string | null>(`SELECT to_jsonb(id) FROM public.ediel_messages WHERE related_message_id=${lit(sourceMessage.id)} AND direction='outbound'
      AND message_family=${lit(family)} AND coalesce(ack_outcome,'')=${lit(call.outcome ?? '')} AND status NOT IN ('cancelled','failed')
      AND coalesce(parsed_payload->>'ackScope','message')<>'transaction' LIMIT 1;`)
    if (existing) return { id: existing }
  }
  const id = randomUUID(), route = randomUUID(), profile = randomUUID()
  // The PRODAT ACK scope reads the wire of every new outbound APERAK and refuses a row without one. This row is the answer to
  // a UTILTS original (checked here), whose real E5SE5A wire that trigger leaves alone. Only this insert is outside it.
  const scopeTrigger = family === 'APERAK'
  if (scopeTrigger && sourceMessage.message_family !== 'UTILTS') throw Error('native_ack_fixture_requires_utilts_source')
  const inserted = sql<number>(`BEGIN;
    ${scopeTrigger ? 'ALTER TABLE public.ediel_messages DISABLE TRIGGER ediel_z_reserve_prodat_ack_scope;' : ''}
    INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,environment_type,is_active,route_type,target_system)
    SELECT ${lit(route)},company_id,'Synthetic ACK route '||${lit(route)},'meter_values','bilateral_test',true,'ediel_partner','ediel'
      FROM public.ediel_messages WHERE id=${lit(sourceMessage.id)};
    INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,sender_ediel_id,receiver_ediel_id,
      application_reference,is_enabled,is_active,payload_format,transport_security_mode)
    SELECT ${lit(profile)},company_id,${lit(route)},'Synthetic ACK profile','test','edifact',receiver_ediel_id,sender_ediel_id,
      coalesce(application_reference,'23-DDQ-E66-T'),true,true,'edifact','unencrypted' FROM public.ediel_messages WHERE id=${lit(sourceMessage.id)};
    WITH reg AS (SELECT basis FROM public.resolve_canonical_ediel_rule_pack_with_witness_v1(
        'electricity','UTILTS','E73','','outbound',(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date) AS basis),
      ins AS (INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,related_message_id,
        ack_outcome,transaction_reference,parsed_payload,sender_ediel_id,receiver_ediel_id,application_reference,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,
        rule_profile_version,rule_pack_checksum,rule_pack_snapshot,communication_route_id,route_profile_id,source_operation_id)
      SELECT ${lit(id)},s.company_id,s.environment,'outbound','edifact',${lit(family)},${lit(ackFamily)},'draft',s.id,
        ${lit(call.outcome ?? null)},${lit(transactionReference)},${lit({ ackScope: scope, relatedTransactionReference: related })}::jsonb,s.receiver_ediel_id,s.sender_ediel_id,
        coalesce(s.application_reference,'23-DDQ-E66-T'),(reg.basis->>'rule_pack_id')::uuid,reg.basis->>'profile_key',(reg.basis->>'message_profile_id')::uuid,
        reg.basis->>'original_version',reg.basis->'original_snapshot'->'rulePack'->>'source_hash',reg.basis->'original_snapshot',${lit(route)},${lit(profile)},
        'synthetic-ack-'||${lit(id)}
      FROM public.ediel_messages s CROSS JOIN reg WHERE s.id=${lit(sourceMessage.id)} RETURNING 1)
    SELECT count(*) FROM ins;
    ${scopeTrigger ? 'ALTER TABLE public.ediel_messages ENABLE TRIGGER ediel_z_reserve_prodat_ack_scope;' : ''}
    COMMIT;`)
  if (inserted !== 1) throw Error('native_ack_fixture_outbound_row_not_persisted')
  return { id }
}
