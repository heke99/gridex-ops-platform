import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { listRetentionCronCompanyIds } from '@/lib/gdpr/retentionCronCompanies'
import {
  POA_SIGNING_LINK_FOLLOW_UP_DEFAULT_LIMIT,
  runPoaSigningLinkFollowUpForCompany,
  type PoaSigningLinkFollowUpCompanyResult,
} from '@/lib/customers/poaSigningLinkFollowUpCron'
import { runOutstandingGridOwnerFollowupsForCompany, type OutstandingFollowupsRun } from '@/lib/customer-contracts/contractFacilityReverification'
import { runUploadedPoaStartsForCompany, type UploadedPoaStartsResult } from '@/lib/customers/uploadedPoaUnblock'

// Scheduled retry of the follow-up of accepted fullmakt signing links (archive,
// confirmation, unblocking of work that waited for the fullmakt), and of work that
// waited for the first valid day of a fullmakt uploaded on the customer card, and the
// grid-owner requests of open follow-ups that lacked a fullmakt. One lock per company, so a company is never processed by two runs at once.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ source: 'poa_signing_link_follow_up_cron', event, ...fields }))
}

type CompanyResult = PoaSigningLinkFollowUpCompanyResult & { uploadedPoaStarts?: UploadedPoaStartsResult; gridOwnerFollowups?: OutstandingFollowupsRun }

/** The follow-ups of one company; a failure in one never stops the others. */
async function runCompany(companyId: string, limit: number): Promise<CompanyResult> {
  const links = await runPoaSigningLinkFollowUpForCompany({ companyId, limit }).catch((): PoaSigningLinkFollowUpCompanyResult => (
    { companyId, ok: false, checked: 0, links: [], errorCode: 'poa_signing_link_follow_up_company_failed' }))
  const uploadedPoaStarts = await runUploadedPoaStartsForCompany({ companyId, limit }).catch((): UploadedPoaStartsResult => (
    { companyId, ok: false, checked: 0, outcomes: [] }))
  const gridOwnerFollowups = await runOutstandingGridOwnerFollowupsForCompany({ companyId }).catch((): OutstandingFollowupsRun => (
    { ok: false, checked: 0, requestIds: [] }))
  return { ...links, ok: links.ok && uploadedPoaStarts.ok && gridOwnerFollowups.ok, uploadedPoaStarts, gridOwnerFollowups }
}

async function run(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'POA_SIGNING_LINK_CRON_SECRET', allowVercelCron: true })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  const limitRaw = Number(request.nextUrl.searchParams.get('limit') ?? POA_SIGNING_LINK_FOLLOW_UP_DEFAULT_LIMIT)
  const limit = Number.isFinite(limitRaw) ? limitRaw : POA_SIGNING_LINK_FOLLOW_UP_DEFAULT_LIMIT
  const runId = randomUUID()
  let companyIds: string[]
  try {
    companyIds = await listRetentionCronCompanyIds('poa_signing_link_follow_up_invalid_company_selection')
  } catch {
    log('failed', { runId, code: 'poa_signing_link_follow_up_company_list_failed' })
    return NextResponse.json({ ok: false, code: 'poa_signing_link_follow_up_company_list_failed', run_id: runId }, { status: 500 })
  }
  const companies: CompanyResult[] = []
  for (const companyId of companyIds) {
    try {
      companies.push(await withAutomationLock({
        lockKey: `poa-signing-link:follow-up:${companyId}`,
        companyId,
        ttlSeconds: 900,
        metadata: { source: 'poa_signing_link_follow_up_cron', run_id: runId },
        run: () => runCompany(companyId, limit),
      }))
    } catch (error) {
      const running = Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === 'automation_already_running')
      companies.push({ companyId, ok: running, checked: 0, links: [],
        errorCode: running ? 'automation_already_running' : 'poa_signing_link_follow_up_company_failed' })
    }
  }
  const failed = companies.filter((company) => !company.ok).length
  log('finished', { runId, companyCount: companies.length, failedCount: failed })
  return NextResponse.json({ ok: failed === 0, run_id: runId, failed_count: failed, companies }, { status: failed === 0 ? 200 : 207 })
}

export async function GET(request: NextRequest) { return run(request) }
export async function POST(request: NextRequest) { return run(request) }
