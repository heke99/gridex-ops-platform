// EDI-07/EDI-13 defense in depth: after the database read, the returned company scope must equal
// the session company, as EDI-03/10/12 already require; otherwise fail closed with no page or bytes.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))

import { readBeneficiaryExport } from '@/lib/ediel/services/beneficiaryExport'
import { readRequestedCustomerChangeSourceBytes } from '@/lib/ediel/production/requestedCustomerChangeSource'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2), actor = uuid(3), otherActor = uuid(4), job = uuid(5), artifact = uuid(6)
const page = {
  grantId: uuid(10), grantVersion: 1, seriesId: uuid(11), consumerReceiptId: uuid(12),
  rows: [{ reading_at: '2026-11-01T00:00:00.000Z', quantity: '123.456', unit: 'KWH' }],
  next: null,
  provenance: { version: 1, sourceMessageId: uuid(13), sourceRawHash: 'a'.repeat(64), sourceFamily: 'UTILTS', sourceCode: 'E66',
    sourceEnvironment: 'test', sourceRole: 'DGI', sourceApplicationReference: '23-DGI-E66-T', sourceSenderEdielId: '54321',
    receiverActorId: uuid(14), receiverRole: 'energy_service_company', contractVersion: 1, contractHash: 'b'.repeat(64),
    purpose: 'billing', fields: ['reading_at', 'quantity', 'unit'], qualityOrigin: null },
}

beforeEach(() => { vi.resetAllMocks() })

describe('EDI-07 readBeneficiaryExport post-read company check', () => {
  const read = () => readBeneficiaryExport({ beneficiaryCompanyId: companyA, actorUserId: actor, jobId: job })
  const reply = (extra: Record<string, unknown>) => ports.rpc.mockResolvedValue({ data: { jobId: job, status: 'completed', page, ...extra }, error: null })

  it('rejects a page without provenance even for the correct company and actor', async () => {
    reply({ beneficiaryCompanyId: companyA, actorUserId: actor, page: { ...page, provenance: null } })
    await expect(read()).rejects.toThrow('ediel_beneficiary_provenance_invalid')
  })

  it('returns the page when the returned company and actor match the session', async () => {
    reply({ beneficiaryCompanyId: companyA, actorUserId: actor })
    await expect(read()).resolves.toEqual({ jobId: job, status: 'completed', page })
    expect(ports.rpc).toHaveBeenCalledWith('ediel_read_beneficiary_export_v1', { p_beneficiary_company_id: companyA, p_actor_user_id: actor, p_job_id: job })
  })

  it.each([
    ['another company', { beneficiaryCompanyId: companyB, actorUserId: actor }],
    ['another actor', { beneficiaryCompanyId: companyA, actorUserId: otherActor }],
    ['a missing company scope', { actorUserId: actor }],
    ['a missing actor scope', { beneficiaryCompanyId: companyA }],
  ])('refuses %s with no page returned', async (_label, extra) => {
    reply(extra)
    let value: unknown
    await expect(read().then(v => { value = v })).rejects.toThrow('ediel_export_scope_mismatch')
    expect(value).toBeUndefined()
  })
})

describe('EDI-13 readRequestedCustomerChangeSourceBytes post-read company check', () => {
  const pdf = Buffer.from('%PDF-1.7 requested change source')
  const base = {
    artifactId: artifact, agreementId: uuid(8), supplyPeriodId: uuid(9), contractId: uuid(10), eventId: null,
    sourceReference: 'ref', sourceVersion: '1', sourceHash: createHash('sha256').update(pdf).digest('hex'), claimsHash: 'c'.repeat(64),
    mimeType: 'application/pdf', byteLength: pdf.length, status: 'archived', missing: [], bytesBase64: pdf.toString('base64'),
  }
  const read = () => readRequestedCustomerChangeSourceBytes({ companyId: companyA, actorUserId: actor, artifactId: artifact })

  it('returns the bytes when the returned company matches the session', async () => {
    ports.rpc.mockResolvedValue({ data: { ...base, companyId: companyA }, error: null })
    const result = await read()
    expect(Buffer.from(result.bytes).equals(pdf)).toBe(true)
    expect(ports.rpc).toHaveBeenCalledWith('ediel_read_requested_customer_change_v1', { p_company_id: companyA, p_actor_user_id: actor, p_artifact_id: artifact, p_include_bytes: true })
  })

  it.each([
    ['another company', { companyId: companyB }],
    ['a missing company scope', {}],
  ])('refuses %s with no bytes returned', async (_label, extra) => {
    ports.rpc.mockResolvedValue({ data: { ...base, ...extra }, error: null })
    let value: unknown
    await expect(read().then(v => { value = v })).rejects.toThrow('requested_customer_change_scope_invalid')
    expect(value).toBeUndefined()
  })
})
