// r4456: PB.03, NY.53, NY.63
// Två personer beslutar samtidigt på en riktig databas med riktiga inloggningar: högst en version av
// kunduppgifterna gäller, och en återkallelse låter aldrig en äldre version börja gälla. Inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { decisionUser } from './helpers/ediel-decision-original-native-fixture'
import { seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal } from './helpers/ediel-normal-switch-native-fixture'
import { supabaseService } from '@/lib/supabase/service'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-notifications/notificationOrchestrator', () => ({ enqueueCustomerLifecycleNotification: async () => null }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: async () => null }))

const permissions = ['communication.read', 'communication.write', 'customers.read', 'customers.write', 'contracts.read', 'contracts.write', 'metering.read', 'metering.write', 'ediel.source.review']
type Archived = { artifactId: string; sourceHash: string; agreementHash: string; claimsHash: string }

it('samtidiga granskningar och återkallelser ger högst en gällande version', async () => {
  const f = await seedNormalSwitchNativeFixture()
  const password = randomUUID() + 'Aa1!'
  const [uploader, reviewer, second] = [await decisionUser(f.companyId, permissions, password), await decisionUser(f.companyId, permissions, password), await decisionUser(f.companyId, permissions, password)]
  const document = sql<{ bucket: string; path: string }>(`SELECT jsonb_build_object('bucket',storage_bucket,'path',storage_path) FROM public.customer_contract_documents
    WHERE company_id=${literal(f.companyId)} AND customer_contract_id=${literal(f.contractId)} AND document_type='signed_contract_pdf' ORDER BY id LIMIT 1`)
  const stored = await supabaseService.storage.from(document.bucket).download(document.path)
  expect(stored.error).toBeNull()
  const pdf = Buffer.from(await stored.data!.arrayBuffer())
  // Fixturens egen uppgift är den äldre version som aldrig får börja gälla igen.
  const seeded = sql<{ identity: unknown; masterdata: Record<string, unknown> }>(`SELECT jsonb_build_object('identity',customer_identity,'masterdata',end_user_masterdata) FROM gridex_customer_masterdata.signed_declarations WHERE company_id=${literal(f.companyId)}`)
  const sent = () => sql(`SELECT jsonb_agg(jsonb_build_object('id',id,'payload',raw_payload,'hash',immutable_payload_hash) ORDER BY id) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)
  const before = sent()
  expect(before).toHaveLength(1)

  const archive = async (street: string) => {
    const claims = { customerIdentity: seeded.identity, endUserMasterdata: { ...seeded.masterdata, streetParts: [street] }, sourceReference: 'Syntetiskt avtal', sourceVersion: street, validFrom: '2026-02-01T00:00:00+01:00', validTo: null }
    const packet = { format: 'ediel_contract_registered_source_v1', kind: 'masterdata_declaration', environment: 'test', contractId: f.contractId, agreementHash: createHash('sha256').update(pdf).digest('hex'), claims }
    const result = await uploader.client.rpc('ediel_archive_contract_original_source_v1', { p_company_id: f.companyId, p_actor_user_id: uploader.id, p_contract_id: f.contractId, p_environment: 'test', p_kind: 'masterdata_declaration',
      p_submission: { agreementBase64: pdf.toString('base64'), sourceBase64: Buffer.from(JSON.stringify(packet)).toString('base64'), issuerKeyId: null, representationId: null, signatureHex: null } })
    expect(result.error).toBeNull()
    expect(result.data.missing).toEqual(['independent_current_source_review'])
    return { street, ...result.data as Archived }
  }
  const approve = async (actor: typeof reviewer, a: Archived) => {
    const result = await actor.client.rpc('ediel_review_contract_original_source_v1', { p_company_id: f.companyId, p_actor_user_id: actor.id, p_artifact_id: a.artifactId,
      p_review: { sourceHash: a.sourceHash, agreementHash: a.agreementHash, claimsHash: a.claimsHash, decision: 'approve', reason: 'Syntetisk samtidig granskning' } })
    expect(result.error).toBeNull()
    return String(result.data.status)
  }
  const revoke = async (a: Archived) => {
    const result = await supabaseService.rpc('ediel_revoke_customer_masterdata_source_v1', { p_company_id: f.companyId, p_actor_user_id: reviewer.id, p_artifact_id: a.artifactId, p_reason: 'Syntetisk återkallelse' })
    return result.error?.message ?? String(result.data.status)
  }
  const applies = async () => {
    const result = await supabaseService.rpc('ediel_prepare_customer_masterdata_v1', { p_company_id: f.companyId, p_customer_id: f.customerId, p_actor_user_id: uploader.id, p_as_of: `${futureNativeSupplyDate()}T00:00:00+01:00`, p_environment: 'test' })
    expect(result.error).toBeNull()
    return result.data.status === 'authorized' ? result.data.endUserMasterdata.streetParts[0] as string : (result.data.missing as string[]).join()
  }
  const latest = () => sql<string>(`SELECT to_jsonb(end_user_masterdata#>>'{streetParts,0}') FROM gridex_customer_masterdata.signed_declarations WHERE company_id=${literal(f.companyId)} ORDER BY valid_from DESC,approved_at DESC LIMIT 1`)

  let current = await applies()
  for (let round = 1; round <= 4; round++) {
    // Olika personer godkänner var sin version i samma ögonblick.
    const versions = [await archive(`Gatan ${round}A`), await archive(`Gatan ${round}B`)]
    const statuses = await Promise.all([approve(reviewer, versions[0]), approve(second, versions[1])])
    expect(statuses).toContain('authorized')
    current = await applies()
    expect(versions.filter((_, n) => statuses[n] === 'authorized').map(v => v.street)).toContain(current)
    expect(current).toBe(latest())

    // Den gällande återkallas två gånger samtidigt som en ny godkänns.
    const winner = versions.find(v => v.street === current)!, next = await archive(`Gatan ${round}C`)
    const [first, repeated, approved] = await Promise.all([revoke(winner), revoke(winner), approve(reviewer, next)])
    expect([first, repeated].sort()).toEqual(['contract_intake_already_revoked', 'revoked'])
    const after = await applies()
    expect(approved === 'authorized' ? [next.street, 'registered_masterdata_revoked'] : ['registered_masterdata_revoked']).toContain(after)

    // En version som godkänns efter återkallelsen gäller.
    const settled = await archive(`Gatan ${round}D`)
    expect(await approve(second, settled)).toBe('authorized')
    expect(await applies()).toBe(settled.street)
  }
  expect(sent()).toEqual(before)
})
