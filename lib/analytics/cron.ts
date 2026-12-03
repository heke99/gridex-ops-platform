import { timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { supabaseService } from '@/lib/supabase/service'

function timingSafeEquals(candidate: string, secret: string): boolean {
  const left = Buffer.from(candidate)
  const right = Buffer.from(secret)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function isAnalyticsCronAuthorized(request: NextRequest): boolean {
  const secrets = [process.env.ANALYTICS_CRON_SECRET, process.env.CRON_SECRET]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)
  if (secrets.length === 0) return false

  const authorization = request.headers.get('authorization') ?? ''
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : null
  const headerSecret = String(request.headers.get('x-cron-secret') ?? '').trim() || null

  return [bearer, headerSecret].some((candidate) =>
    Boolean(candidate && secrets.some((secret) => timingSafeEquals(candidate, secret)))
  )
}

const ANALYTICS_COMPANY_PAGE_SIZE = 1000

export async function listAnalyticsCompanyIds(): Promise<string[]> {
  // Governance uses companies.status (active/onboarding/paused/...). The
  // legacy is_active flag is not kept in sync and must not decide which
  // tenants get analytics. Keyset pagination on the primary key gives a
  // stable, complete selection beyond one PostgREST page.
  const ids: string[] = []
  let after: string | null = null
  for (;;) {
    let query = supabaseService
      .from('companies')
      .select('id')
      .in('status', ['active', 'onboarding'])
    if (after !== null) query = query.gt('id', after)
    const { data, error } = await query.order('id', { ascending: true }).limit(ANALYTICS_COMPANY_PAGE_SIZE)

    if (error) throw error
    const page = (data ?? []).map((row) => row.id as string)
    ids.push(...page)
    if (page.length < ANALYTICS_COMPANY_PAGE_SIZE) return ids
    after = page[page.length - 1]
  }
}
