import { RESTRICTED_CUSTOMER_LABEL, withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { protectedCustomerAccess, protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { readAllRows, readByIds } from '@/lib/db/completeRead'
import { supabaseService } from '@/lib/supabase/service'
import {
  normalizeIdentityDigits,
  normalizeMatchEmail,
} from '@/lib/customers/matchingService'

export type DuplicateCustomerCandidate = {
  id: string
  company_id: string | null
  customer_number: string | null
  full_name: string | null
  first_name: string | null
  last_name: string | null
  company_name: string | null
  email: string | null
  personal_number: string | null
  org_number: string | null
  created_at: string | null
}

export type DuplicateCustomerGroup = {
  groupKey: string
  reason: string
  candidates: DuplicateCustomerCandidate[]
}

// Name grouping keeps a loose normalization (diacritics/spacing insensitive);
// identity fields use the SAME normalization as the canonical matcher
// (lib/customers/matchingService.ts) so this page and the intake dedupe can
// never disagree about what counts as the same identity.
function normalizeName(value: string | null | undefined): string | null {
  const cleaned = String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9åäö@.]+/gi, '')
  return cleaned || null
}

function displayName(row: DuplicateCustomerCandidate): string {
  return row.full_name || [row.first_name, row.last_name].filter(Boolean).join(' ').trim() || row.company_name || row.email || row.customer_number || 'Kund'
}

function pushGroup(
  groups: DuplicateCustomerGroup[],
  seen: Set<string>,
  key: string,
  reason: string,
  candidates: DuplicateCustomerCandidate[]
) {
  const unique = Array.from(new Map(candidates.map((row) => [row.id, row])).values())
  if (unique.length < 2) return
  const signature = `${reason}:${unique.map((row) => row.id).sort().join('|')}`
  if (seen.has(signature)) return
  seen.add(signature)
  groups.push({ groupKey: key, reason, candidates: unique })
}

// Keep any permission to read protected cards local to this list.
const readCandidates = withProtectedCustomerMask(async (companyId: string | null, actorUserId: string) => {
  const protectedIds = await protectedCustomerIds(companyId)
  const opened = new Map<string, string>()
  if (actorUserId && protectedIds.size) {
    const cards = await readByIds<{ id: string; company_id: string | null }>(protectedIds, (ids, from, to) => {
      const cardPage = supabaseService.from('customers').select('id, company_id').in('id', ids).order('id').range(from, to)
      return companyId ? cardPage.eq('company_id', companyId) : cardPage
    })
    for (const row of cards) {
      if (!row.company_id || (companyId && row.company_id !== companyId) || !protectedIds.has(row.id)) continue
      const access = await protectedCustomerAccess({ companyId: row.company_id, actorUserId, customerId: row.id })
      if (access === 'allowed') opened.set(row.id, row.company_id)
    }
  }

  // Ett kort som redan är sammanslaget är inget nytt förslag.
  const rows = await readAllRows<DuplicateCustomerCandidate>((from, to) => {
    const page = supabaseService
      .from('customers')
      .select('id, company_id, customer_number, full_name, first_name, last_name, company_name, email, personal_number, org_number, created_at')
      .is('merged_into_customer_id', null)
      .order('created_at', { ascending: false }).order('id').range(from, to)
    return companyId ? page.eq('company_id', companyId) : page
  }, { pageSize: 1000, maxRows: 200_000 })

  // Masked rows all carry the same neutral text; they are not duplicates of each other.
  return rows.filter(row =>
    (!companyId || row.company_id === companyId) && row.full_name !== RESTRICTED_CUSTOMER_LABEL &&
    (!protectedIds.has(row.id) || opened.get(row.id) === row.company_id))
})

export async function listDuplicateCustomerGroups(companyId: string | null, actorUserId: string): Promise<DuplicateCustomerGroup[]> {
  const rows = await readCandidates(companyId, actorUserId)
  const byEmail = new Map<string, DuplicateCustomerCandidate[]>()
  const byPersonal = new Map<string, DuplicateCustomerCandidate[]>()
  const byOrg = new Map<string, DuplicateCustomerCandidate[]>()
  const byName = new Map<string, DuplicateCustomerCandidate[]>()

  const add = (index: Map<string, DuplicateCustomerCandidate[]>, key: string, row: DuplicateCustomerCandidate) => {
    const members = index.get(key)
    if (members) members.push(row)
    else index.set(key, [row])
  }

  for (const row of rows) {
    // Duplicates are only meaningful (and mergeable) inside one tenant.
    const tenant = row.company_id ?? 'none'
    const scoped = (value: string | null) => (value ? `${tenant}:${value}` : null)
    const email = scoped(normalizeMatchEmail(row.email))
    const personal = scoped(normalizeIdentityDigits(row.personal_number))
    const org = scoped(normalizeIdentityDigits(row.org_number))
    const rawName = normalizeName(displayName(row))
    const name = rawName && rawName.length > 6 ? scoped(rawName) : null
    if (email) add(byEmail, email, row)
    if (personal) add(byPersonal, personal, row)
    if (org) add(byOrg, org, row)
    if (name) add(byName, name, row)
  }

  const groups: DuplicateCustomerGroup[] = []
  const seen = new Set<string>()
  for (const [key, candidates] of byEmail) pushGroup(groups, seen, key, 'Samma e-post', candidates)
  for (const [key, candidates] of byPersonal) pushGroup(groups, seen, key, 'Samma personnummer', candidates)
  for (const [key, candidates] of byOrg) pushGroup(groups, seen, key, 'Samma organisationsnummer', candidates)
  for (const [key, candidates] of byName) pushGroup(groups, seen, key, 'Samma namn', candidates)

  return groups
}
