import { tenantDb } from '@/lib/supabase/tenantDb'

/**
 * F-skatt per company (owner decision A, 2026-12-19). Stored on public.companies
 * (migration 20261219350000_company_f_tax_approval.sql). A workspace mirrors its legal owner in
 * the database, so it is set on the legal entity only.
 *
 * Reads and writes are keyed by the company's own id through tenantDb(companyId): the companies
 * table has no company_id column, so the row is selected with `.eq('id', companyId)` on the
 * tenant-bound client and never by a caller-chosen other id.
 */
export type CompanyFTax = {
  companyId: string
  legalCompanyId: string | null
  approved: boolean | null
  approvedOn: string | null
  note: string | null
}

export type CompanyFTaxInput = {
  approved: boolean | null
  approvedOn: string | null
  note: string | null
}

export class CompanyFTaxError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

const COLUMNS = 'id,legal_company_id,f_tax_approved,f_tax_approved_on,f_tax_verification_note'

type Row = {
  id: string
  legal_company_id: string | null
  f_tax_approved: boolean | null
  f_tax_approved_on: string | null
  f_tax_verification_note: string | null
}

type Single = PromiseLike<{ data: unknown; error: { message?: string } | null }>
// The generated database types predate the F-tax columns (generated types are regenerated
// separately), so this file talks to the table through a narrow untyped builder.
type Filter = {
  eq(column: string, value: string): Filter
  is(column: string, value: null): Filter
  select(columns: string): Filter
  maybeSingle(): Single
}
type CompaniesTable = { select(columns: string): Filter; update(values: Record<string, unknown>): Filter }

function companies(companyId: string): CompaniesTable {
  return tenantDb(companyId).unscoped().from('companies') as unknown as CompaniesTable
}

function fromRow(row: Row): CompanyFTax {
  return {
    companyId: row.id,
    legalCompanyId: row.legal_company_id ?? null,
    approved: typeof row.f_tax_approved === 'boolean' ? row.f_tax_approved : null,
    approvedOn: row.f_tax_approved_on ?? null,
    note: row.f_tax_verification_note ?? null,
  }
}

export async function readCompanyFTax(companyId: string): Promise<CompanyFTax | null> {
  const scoped = tenantDb(companyId).companyId
  const { data, error } = await (companies(scoped).select(COLUMNS).eq('id', scoped).maybeSingle())
  if (error) throw new CompanyFTaxError('f_tax_read_failed', 'F-skatteuppgiften kunde inte läsas.')
  return data ? fromRow(data as Row) : null
}

/** Parses the staff form. 'approved' is 'yes' | 'no' | '' (unset). */
export function parseCompanyFTaxForm(form: { get(name: string): unknown }): CompanyFTaxInput {
  const text = (name: string) => String(form.get(name) ?? '').trim()
  const choice = text('f_tax_approved')
  const approved = choice === 'yes' ? true : choice === 'no' ? false : choice === '' ? null : undefined
  if (approved === undefined) throw new CompanyFTaxError('f_tax_choice_invalid', 'Välj Ja, Nej eller Inte angivet för F-skatt.')
  const approvedOn = text('f_tax_approved_on') || null
  if (approvedOn && (!/^\d{4}-\d{2}-\d{2}$/.test(approvedOn) || Number.isNaN(Date.parse(`${approvedOn}T00:00:00Z`)) ||
      new Date(`${approvedOn}T00:00:00Z`).toISOString().slice(0, 10) !== approvedOn)) {
    throw new CompanyFTaxError('f_tax_date_invalid', 'Datumet för F-skattegodkännandet är ogiltigt (ÅÅÅÅ-MM-DD).')
  }
  if (approvedOn && approved !== true) {
    throw new CompanyFTaxError('f_tax_date_requires_approval', 'Datum kan bara anges när bolaget är godkänt för F-skatt.')
  }
  const note = text('f_tax_verification_note') || null
  if (note && note.length > 500) throw new CompanyFTaxError('f_tax_note_too_long', 'Anteckningen får vara högst 500 tecken.')
  return { approved, approvedOn, note }
}

/**
 * Saves the F-tax setting of exactly this company. A workspace is refused: its value is its
 * legal owner's and the database would overwrite it anyway.
 */
export async function saveCompanyFTax(companyId: string, input: CompanyFTaxInput):
  Promise<{ before: CompanyFTax; after: CompanyFTax }> {
  const scoped = tenantDb(companyId).companyId
  const before = await readCompanyFTax(scoped)
  if (!before) throw new CompanyFTaxError('f_tax_company_missing', 'Bolaget hittades inte.')
  if (before.legalCompanyId) {
    throw new CompanyFTaxError('f_tax_workspace_mirrors_owner',
      'F-skatt anges på det juridiska bolaget. Arbetsytan visar alltid ägarens uppgift.')
  }
  const { data, error } = await (companies(scoped).update({
    f_tax_approved: input.approved,
    f_tax_approved_on: input.approved === true ? input.approvedOn : null,
    f_tax_verification_note: input.note,
  }).eq('id', scoped).is('legal_company_id', null).select(COLUMNS).maybeSingle())
  if (error) throw new CompanyFTaxError('f_tax_save_failed', 'F-skatteuppgiften kunde inte sparas.')
  if (!data) throw new CompanyFTaxError('f_tax_company_missing', 'Bolaget hittades inte.')
  return { before, after: fromRow(data as Row) }
}
