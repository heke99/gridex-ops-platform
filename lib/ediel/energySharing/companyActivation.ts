// S-läget i sändningskontrollen (granskning av delivery2, punkt 2): regelboksvalideringen och
// meddelandepolicyn får bolagets eget aktiveringsbevis, läst ur bolagets lagrade post
// (ediel_energy_sharing_s_activations, company_id + miljö), aldrig ur anroparens indata.
// Beviset väljs bara om det öppnar spärren vid dagen; annars stängd aktivering.
import { edielEnergySharingEvidenceOpens, type EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'
import { energySharingEvidenceFromRow, type SModeActivationRow } from './sMode'

const COLUMNS = 'id, company_id, environment, revoked_at, effective_from, dgi_ediel_id, role, purpose, quarter_metering_ref, tested_families, tested_messages, edition, tested_association_code'

/** Avgör från lagrade rader (bolagets egna) vilket bevis som öppnar spärren vid dagen. */
export function companyEnergySharingActivationFromRows(rows: readonly SModeActivationRow[],
  scope: { companyId: string, environment: string }, admissionDate: string): EdielCapabilityActivation {
  for (const row of rows) {
    if (row.company_id !== scope.companyId || row.environment !== scope.environment) continue
    const activation = { dgiRoleVerified: true, ...scope, evidence: energySharingEvidenceFromRow(row) }
    if (edielEnergySharingEvidenceOpens(activation, admissionDate)) return activation
  }
  return { dgiRoleVerified: false, ...scope, evidence: null }
}

/** Läser bolagets egna ej återkallade bevis med tjänsteklienten, bundet till bolag och miljö. */
export async function loadCompanyEnergySharingActivation(input: { companyId: string, environment: string, admissionDate: string }) {
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.from('ediel_energy_sharing_s_activations').select(COLUMNS)
    .eq('company_id', input.companyId).eq('environment', input.environment).is('revoked_at', null)
    .order('effective_from', { ascending: true })
  if (error) throw new Error(`ediel_energy_sharing_activation_read_failed:${error.message}`)
  return companyEnergySharingActivationFromRows((data ?? []) as unknown as SModeActivationRow[],
    { companyId: input.companyId, environment: input.environment }, input.admissionDate)
}
