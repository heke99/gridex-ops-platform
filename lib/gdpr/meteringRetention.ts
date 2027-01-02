import 'server-only'
import { adminProblem } from '@/lib/admin/adminProblem'
import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

// SV.09 och R5.14. Läser listan över mätvärden som får gallras och varför resten behålls, och
// sparar räkenskapsårets slut. Ingenting raderas härifrån och listan innehåller inga mätvärden.

const day = z.iso.date()
const period = z.union([day, z.iso.datetime({ offset: true })]).refine(value => Number.isFinite(Date.parse(value)))
const row = z.object({
  facilityId: z.string(), meteringPointId: z.string().nullable(), calendarYear: z.number().int(), periodStart: period, periodEnd: period,
  roles: z.array(z.enum(['supplier', 'energy_service', 'unknown'])), permissionIds: z.array(z.string()),
  earliestErasureDay: day.nullable(), erasable: z.boolean(), reasonCodes: z.array(z.string()), records: z.number().int(),
})
const list = z.object({
  companyId: z.string(), day, deletionActivated: z.literal(false),
  policy: z.object({ otherMonths: z.number().int().nullable(), accountingMonths: z.number().int().nullable(), fiscalYearEnd: day.nullable() }),
  rows: z.array(row), nextFacility: z.string().nullable(),
})
export type MeteringRetentionList = z.infer<typeof list> & { incomplete?: true }

export class MeteringRetentionError extends Error {
  constructor(readonly code: string) { super(code) }
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc(name, args)
  if (error) throw new MeteringRetentionError(/^(metering_retention|company_fiscal_year_end)_[a-z_]+/.exec(error.message ?? '')?.[0] ?? 'metering_retention_unavailable')
  return data
}

/** En sida: högst `facilities` anläggningar. Skicka nextFacility som `after` för nästa sida. */
export async function listMeteringRetention(input: { companyId: string; day: string; after?: string | null; facilities?: number }): Promise<MeteringRetentionList> {
  const parsed = list.extend({rows:z.array(z.unknown())}).safeParse(await call('gridex_metering_retention_list_v1', {
    p_company_id: input.companyId, p_day: input.day, p_after_facility: input.after ?? null, p_facility_limit: input.facilities ?? 10,
  }))
  if (!parsed.success || parsed.data.companyId !== input.companyId || parsed.data.day !== input.day) throw new MeteringRetentionError('metering_retention_unavailable')
  const rows = readListRows<z.infer<typeof row>>('metering_retention', parsed.data.rows, row)
  if (parsed.data.rows.length && !rows.length) throw new MeteringRetentionError('metering_retention_unavailable')
  return rows.length === parsed.data.rows.length ? { ...parsed.data, rows } : { ...parsed.data, rows, incomplete:true }
}

/** NULL tar bort inställningen. Databasen prövar behörigheten och skriver revisionsloggen. */
export async function setFiscalYearEnd(input: { companyId: string; actorUserId: string; fiscalYearEnd: string | null }): Promise<void> {
  await call('gridex_set_company_fiscal_year_end_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_fiscal_year_end: input.fiscalYearEnd })
}

export const RETENTION_ROLES: Record<string, string> = { supplier: 'Elleverantör', energy_service: 'Energitjänsteföretag', unknown: 'Okänd roll' }

export const RETENTION_REASONS: Record<string, string> = {
  no_decided_retention_period: 'Lagringstid saknas',
  within_retention_period: 'Lagringstiden har inte gått ut',
  accounting_information: 'Ingår i fakturaunderlag',
  accounting_date_missing: 'Fakturadatum saknas',
  customer_unresolved: 'Kunden kunde inte fastställas',
  legal_hold: 'Laglig spärr',
  open_dispute: 'Öppen tvist',
  other_valid_permission: 'Ett gällande tillstånd täcker perioden',
  processing_restriction_active: 'Kundens uppgifter har begränsad behandling',
  correction_basis: 'Underlag för en rättelse',
}

const ERRORS: Record<string, string> = {
  company_fiscal_year_end_forbidden: 'Du saknar behörighet att ändra räkenskapsåret för bolaget.',
  company_fiscal_year_end_invalid: 'Ange räkenskapsårets sista dag. Den är alltid den sista dagen i en månad.',
}
export const retentionErrorCode = (error: unknown) => error instanceof MeteringRetentionError ? error.code : 'unknown'
export const retentionErrorMessage = (code: string) => Object.hasOwn(ERRORS, code) ? ERRORS[code] : adminProblem('GX-FISCAL-YEAR-SAVE','Ändringen kunde inte bekräftas.','verify')
