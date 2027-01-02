// Bolagets balansansvarig i Sverige med undantag per nätområde och riktning (R44.5.6 PB.03, NY.53, NY.63).
// Bolagets eget val gäller direkt för hela Sverige utan dokument. Ett undantag registreras med underlag och
// godkänns av en behörig person. Databasen prövar bolag och behörighet igen. Ingenting skickas härifrån.
import { createHash } from 'node:crypto'
import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

export const COMPANY_BRP_MAX_BYTES = 10 * 1024 * 1024
export const COMPANY_BRP_READ_PERMISSIONS = ['communication.read', 'customers.read', 'contracts.read'] as const
export const COMPANY_BRP_WRITE_PERMISSIONS = ['communication.write', 'customers.write', 'contracts.write'] as const
export const COMPANY_BRP_REVIEW_PERMISSIONS = [...COMPANY_BRP_WRITE_PERMISSIONS, 'ediel.source.review'] as const

export type CompanyBrpActor = { companyId: string; actorUserId: string }
export class CompanyBrpError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'CompanyBrpError' }
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) })
const text = (max: number) => z.string().trim().min(1).max(max)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const areaSchema = z.object({
  environment: z.enum(['test', 'production']),
  gridAreaCode: text(35),
  direction: z.enum(['consumption', 'production']),
  dsoEdielId: z.string().trim().regex(/^\d{5}$/),
  brpEdielId: z.string().trim().regex(/^\d{5}$/),
  validFrom: day,
  /** Sista dagen uppgiften gäller. Tom: tills vidare. */
  validThrough: day.nullable(),
  sourceReference: text(500),
  sourceVersion: text(100),
  sourceMimeType: z.enum(['application/pdf', 'text/plain']),
  sourceBase64: z.string().min(1).max(Math.ceil(COMPANY_BRP_MAX_BYTES / 3) * 4),
}).strict()
const national = { gridAreaCode: z.null(), dsoEdielId: z.null(), direction: z.literal('both') }
const registrationSchema = z.union([areaSchema, areaSchema.extend(national)])
  .refine(value => value.validThrough === null || value.validThrough >= value.validFrom)
export type CompanyBrpRegistration = z.input<typeof registrationSchema>

const areaRow = z.object({
  registrationId: z.string().uuid(), basis: z.enum(['document', 'company_choice']).default('document'),
  environment: z.enum(['test', 'production']), gridAreaCode: z.string(), direction: z.enum(['consumption', 'production']),
  dsoEdielId: areaSchema.shape.dsoEdielId, dsoName: z.string().nullable(), brpEdielId: areaSchema.shape.brpEdielId, brpName: z.string().nullable(),
  validFrom: day, validThrough: day.nullable(), sourceReference: z.string(), sourceVersion: z.string(), sourceSha256: hash,
  registeredBy: z.string().uuid(), registeredByName: z.string().nullable(), registeredAt: z.string(),
  reviewedByName: z.string().nullable(), reviewedAt: z.string().nullable(), reviewReason: z.string().nullable(), revokedReason: z.string().nullable(),
  status: z.enum(['registered', 'approved', 'rejected', 'withdrawn', 'revoked']),
})
const rowSchema = z.union([areaRow, areaRow.extend(national)])
export type CompanyBrpRow = z.infer<typeof rowSchema>

async function call(name: string, actor: CompanyBrpActor, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await supabaseService.rpc(name, { p_company_id: actor.companyId, p_actor_user_id: actor.actorUserId, ...args })
  if (error) {
    // Egna koder visas som svensk text. Allt annat är ett tekniskt fel och skickas vidare.
    if (/^company_brp_[a-z_]+$/.test(error.message)) throw new CompanyBrpError(error.message)
    throw error
  }
  return data
}

export async function registerCompanyBrp(actor: CompanyBrpActor, input: CompanyBrpRegistration) {
  const parsed = registrationSchema.safeParse(input)
  if (!parsed.success) throw new CompanyBrpError('company_brp_registration_invalid')
  const original = Buffer.from(parsed.data.sourceBase64, 'base64')
  if (!original.length || original.length > COMPANY_BRP_MAX_BYTES || (parsed.data.sourceMimeType === 'application/pdf' && original.subarray(0, 5).toString('latin1') !== '%PDF-')) {
    throw new CompanyBrpError('company_brp_original_invalid')
  }
  const result = z.object({ status: z.enum(['registered', 'existing']), registrationId: z.string().uuid(), sourceSha256: hash })
    .parse(await call('ediel_register_company_brp_v1', actor, { p_registration: parsed.data }))
  if (result.sourceSha256 !== createHash('sha256').update(original).digest('hex')) throw new Error('company_brp_archive_hash_mismatch')
  return result
}

export async function reviewCompanyBrp(actor: CompanyBrpActor, input: { registrationId: string; sourceSha256: string; decision: 'approve' | 'reject'; reason: string }) {
  return z.object({ status: z.enum(['approved', 'rejected']) }).parse(await call('ediel_review_company_brp_v1', actor, {
    p_registration_id: input.registrationId, p_source_sha256: input.sourceSha256, p_decision: input.decision, p_reason: input.reason }))
}

export async function revokeCompanyBrp(actor: CompanyBrpActor, input: { registrationId: string; reason: string }) {
  return z.object({ status: z.enum(['withdrawn', 'revoked']) }).parse(await call('ediel_revoke_company_brp_v1', actor, { p_registration_id: input.registrationId, p_reason: input.reason }))
}

export async function listCompanyBrp(actor: CompanyBrpActor): Promise<CompanyBrpRow[]> {
  const raw = await call('ediel_list_company_brp_v1', actor)
  const rows = readListRows<CompanyBrpRow>('company_brp', raw, rowSchema)
  if (Array.isArray(raw) && raw.length && !rows.length) throw new CompanyBrpError('company_brp_list_invalid')
  return rows
}

export async function readCompanyBrpOriginal(actor: CompanyBrpActor, registrationId: string): Promise<{ mimeType: string; bytes: Buffer; sha256: string }> {
  const result = z.object({ registrationId: z.literal(registrationId), mimeType: z.enum(['application/pdf', 'text/plain']), sha256: hash, bytesBase64: z.string() })
    .parse(await call('ediel_read_company_brp_original_v1', actor, { p_registration_id: registrationId }))
  const bytes = Buffer.from(result.bytesBase64, 'base64')
  if (createHash('sha256').update(bytes).digest('hex') !== result.sha256) throw new Error('company_brp_read_hash_mismatch')
  return { mimeType: result.mimeType, bytes, sha256: result.sha256 }
}
