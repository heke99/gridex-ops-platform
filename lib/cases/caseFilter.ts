import { strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'
import { isCaseTab, isCaseType, type CaseFilter } from './caseTypes'

export type CaseQuery = Record<string, string | string[] | undefined>
/** Filtret som det står i adressen. bolag används bara för superadmin. kund är kundens id och ger exakt den kunden. */
export type CaseAddress = CaseFilter & { companyId: string | null; customerId: string | null; page: number }

function date(value: string): string | null {
  try { return value ? strictIsoDate(value) : null } catch { return null }
}

/** Läser filtret ur adressen. Ett ogiltigt värde räknas som att filtret inte är valt. */
export function readCaseAddress(query: CaseQuery): CaseAddress {
  const text = (name: string) => { const value = query[name]; return typeof value === 'string' ? value.trim() : '' }
  const id = (name: string) => isUuid(text(name)) ? text(name).toLowerCase() : null
  const page = Number(text('sida'))
  return {
    tab: text('typ') === 'automatiskt_nej' ? 'arkiv' : isCaseTab(text('flik')) ? text('flik') as CaseFilter['tab'] : 'atgard',
    type: isCaseType(text('typ')) ? text('typ') as CaseFilter['type'] : null,
    search: text('sok').slice(0, 120), gridOwnerId: id('natagare'), from: date(text('fran')), to: date(text('till')),
    companyId: id('bolag'), customerId: id('kund'), page: Number.isSafeInteger(page) && page > 0 && page <= 100_000 ? page : 1,
  }
}

/** Adressen för ett filter. Byts något annat än sidan börjar listan om från första sidan. */
export function caseAddressHref(path: string, address: CaseAddress, change: Partial<CaseAddress> = {}): string {
  const next = { ...address, page: 1, ...change }
  const params = new URLSearchParams()
  const set = (name: string, value: string | null) => { if (value) params.set(name, value) }
  set('flik', next.tab === 'atgard' ? null : next.tab)
  set('typ', next.type); set('sok', next.search); set('natagare', next.gridOwnerId); set('fran', next.from); set('till', next.to)
  set('bolag', next.companyId); set('kund', next.customerId); set('sida', next.page > 1 ? String(next.page) : null)
  const text = params.toString()
  return text ? `${path}?${text}` : path
}
