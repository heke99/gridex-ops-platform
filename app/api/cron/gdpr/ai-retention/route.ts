import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { NextResponse, type NextRequest } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { listRetentionCronCompanyIds } from '@/lib/gdpr/retentionCronCompanies'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
  if (!authorizeScheduledRequest({request,dedicatedSecretEnv:'AI_RETENTION_CRON_SECRET',allowVercelCron:true})) {
    return NextResponse.json({ok:false},{status:401})
  }
  const dryRun = process.env.AI_RETENTION_ENABLED !== 'true' || request.nextUrl.searchParams.has('dry_run')
  const companies = await listRetentionCronCompanyIds('ai_retention_invalid_selection')
  let failed=0, eligible=0, purged=0, held=0
  for (const id of companies) {
    try {
      const {data,error} = await supabaseService.rpc('gridex_ai_retention_v1' as never,{p_company:id,p_preview:dryRun} as never)
      const row = data as unknown as {eligible:number,purged:number,held:number}
      if (error || !row || ![row.eligible,row.purged,row.held].every(Number.isSafeInteger)) { failed++; continue }
      eligible+=row.eligible
      purged+=row.purged
      held+=row.held
    } catch { failed++ }
  }
  return NextResponse.json({ok:failed===0,dryRun,failed,eligible,purged,held},{status:failed?503:200})
}
