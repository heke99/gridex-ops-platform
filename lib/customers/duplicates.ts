import { RESTRICTED_CUSTOMER_LABEL, withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { protectedCustomerAccess, protectedCustomerIds } from '@/lib/customers/protectedIdentity'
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

const CANDIDATE_LIMIT = 1200

// Keep any permission to read protected cards local to this list.
const readCandidates = withProtectedCustomerMask(async (companyId: string | null, actorUserId: string) => {
  const protectedIds = await protectedCustomerIds(companyId)
  const opened = new Map<string, string>()
  if (actorUserId && protectedIds.size) {
    // Limit checks to the cards in the list. A platform list can span several companies.
    let scope = supabaseService.from('customers').select('id, company_id')
      .order('created_at', { ascending: false }).order('id').limit(CANDIDATE_LIMIT)
    if (companyId) scope = scope.eq('company_id', companyId)
    const { data, error } = await scope
    if (error) throw error
    for (const row of data ?? []) {
      if (!row.company_id || (companyId && row.company_id !== companyId) || !protectedIds.has(row.id)) continue
      const access = await protectedCustomerAccess({ companyId: row.company_id, actorUserId, customerId: row.id })
      if (access === 'allowed') opened.set(row.id, row.company_id)
    }
  }

  let query = supabaseService
    .from('customers')
    .select('id, company_id, customer_number, full_name, first_name, last_name, company_name, email, personal_number, org_number, created_at')
    .order('created_at', { ascending: false }).order('id').limit(CANDIDATE_LIMIT)

  if (companyId) query = query.eq('company_id', companyId)

  const { data, error } = await query
  if (error) throw error

  // Masked rows all carry the same neutral text; they are not duplicates of each other.
  return ((data ?? []) as DuplicateCustomerCandidate[]).filter(row =>
    (!companyId || row.company_id === companyId) && row.full_name !== RESTRICTED_CUSTOMER_LABEL &&
    (!protectedIds.has(row.id) || opened.get(row.id) === row.company_id))
})

export async function listDuplicateCustomerGroups(companyId: string | null, actorUserId: string): Promise<DuplicateCustomerGroup[]> {
  const rows = await readCandidates(companyId, actorUserId)
  const byEmail = new Map<string, DuplicateCustomerCandidate[]>()
  const byPersonal = new Map<string, DuplicateCustomerCandidate[]>()
  const byOrg = new Map<string, DuplicateCustomerCandidate[]>()
  const byName = new Map<string, DuplicateCustomerCandidate[]>()

  for (const row of rows) {
    // Duplicates are only meaningful (and mergeable) inside one tenant.
    const tenant = row.company_id ?? 'none'
    const scoped = (value: string | null) => (value ? `${tenant}:${value}` : null)
    const email = scoped(normalizeMatchEmail(row.email))
    const personal = scoped(normalizeIdentityDigits(row.personal_number))
    const org = scoped(normalizeIdentityDigits(row.org_number))
    const rawName = normalizeName(displayName(row))
    const name = rawName && rawName.length > 6 ? scoped(rawName) : null
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), row])
    if (personal) byPersonal.set(personal, [...(byPersonal.get(personal) ?? []), row])
    if (org) byOrg.set(org, [...(byOrg.get(org) ?? []), row])
    if (name) byName.set(name, [...(byName.get(name) ?? []), row])
  }

  const groups: DuplicateCustomerGroup[] = []
  const seen = new Set<string>()
  for (const [key, candidates] of byEmail) pushGroup(groups, seen, key, 'Samma e-post', candidates)
  for (const [key, candidates] of byPersonal) pushGroup(groups, seen, key, 'Samma personnummer', candidates)
  for (const [key, candidates] of byOrg) pushGroup(groups, seen, key, 'Samma organisationsnummer', candidates)
  for (const [key, candidates] of byName) pushGroup(groups, seen, key, 'Samma namn', candidates)

  return groups.slice(0, 100)
}
