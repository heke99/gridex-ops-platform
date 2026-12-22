'use server'

import { CUSTOMER_REGISTRATION_REQUIREMENT } from '@/lib/admin/accessModel'
import { requireAdminCustomerIntakeContext } from '@/lib/customers/adminIntakeScope'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { listCustomersPageForCompany } from '@/lib/customers/getCustomers'

export type ExistingCustomerMatch = { id: string; name: string; customerNumber: string | null; contact: string | null }
export type ExistingCustomerSearchResult =
  | { ok: true; matches: ExistingCustomerMatch[]; hasMore: boolean }
  | { ok: false; message: string }

/**
 * H45: the registration form links to an existing customer by search. The company is the one the
 * staff member works in; the company the form was rendered for must be the same, so a search never
 * crosses companies when the company was switched in another tab.
 */
export async function searchExistingCustomersAction(renderedCompanyId: string, rawQuery: string): Promise<ExistingCustomerSearchResult> {
  try {
    await requireAdminActionAccess({ anyOf: ['customers.read', 'masterdata.read'] })
    const { companyId } = await requireAdminCustomerIntakeContext(CUSTOMER_REGISTRATION_REQUIREMENT)
    if (companyId !== renderedCompanyId) {
      return { ok: false, message: 'Du har bytt bolag i en annan flik. Ladda om sidan och sök igen.' }
    }
    const query = String(rawQuery ?? '').trim().slice(0, 200)
    if (query.length < 2) return { ok: false, message: 'Skriv minst två tecken.' }
    const page = await listCustomersPageForCompany({ companyId, query, page: 1, pageSize: 10, summaryOnly: true, includeTotal: false })
    return {
      ok: true,
      hasMore: page.hasMore,
      matches: page.rows.map((row) => ({
        id: row.id,
        name: row.company_name?.trim() || row.full_name?.trim() || [row.first_name, row.last_name].filter(Boolean).join(' ').trim() || 'Namn saknas',
        customerNumber: row.customer_number ?? null,
        contact: row.email ?? row.phone ?? null,
      })),
    }
  } catch (error) {
    console.error('[customer-intake] existing customer search failed', error instanceof Error ? error.message : 'unknown')
    return { ok: false, message: 'Det gick inte att söka just nu. Försök igen.' }
  }
}
