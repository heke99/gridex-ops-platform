import type { NextRequest } from 'next/server'
import { ApiInputError, executeIdempotentPortalWrite, readJsonObject, requireIdempotencyKey, requireIsoDate } from '@/lib/api/strictRequest'
import { customerPortalJson, handleCustomerPortalRouteError, logCustomerPortalSuccess, requireCustomerPortalApiContext } from '@/lib/customer-portal/externalApi'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Command = {
  rpc(name: 'gridex_portal_termination_v1', args: Record<string,string|boolean|null>): PromiseLike<{
    data: unknown; error: {message?:string; code?:string}|null
  }>
}

function reference(value: unknown, field: string) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,240}$/.test(value)) {
    throw new ApiInputError('Ogiltig referens.', 'invalid_field', 400, field)
  }
  return value
}

function receipt(data: unknown) {
  const row = data as Record<string,unknown> | null
  if (row?.status === 'available' || row?.status === 'confirmed') {
    return { status: row.status, end_date: requireIsoDate(row.end_date, 'end_date') }
  }
  if (row?.status === 'case' && typeof row.case_reference === 'string' && /^support_case_[A-Za-z0-9_-]{32}$/.test(row.case_reference)) {
    return { status: row.status, case_reference: row.case_reference }
  }
  if (row?.status === 'needs_review') return { status: row.status }
  throw new Error('termination_receipt_missing')
}

async function submit(request: NextRequest) {
  const context = await requireCustomerPortalApiContext(request,
    ['customer_contracts.terminate','customer_contracts.read','customer_support.read','customer_support.write'], { enforceBinding: true })
  if (!context.ok) return context.response
  const {client,identity,startedAt} = context
  try {
    if (!identity.id || identity.company_id !== client.company_id) throw new ApiInputError('Kundkontot kunde inte verifieras.', 'customer_binding_required', 403)
    const payload = await readJsonObject(request)
    const key = requireIdempotencyKey(request)
    const {action} = payload
    if (typeof action !== 'string' || !['preview','confirm','review'].includes(action) ||
      Object.keys(payload).some(k => !['action','contract_reference','facility_reference','expected_end_date'].includes(k)) ||
      (action === 'confirm') !== Object.hasOwn(payload,'expected_end_date')) {
      throw new ApiInputError('Kontrollera begäran om uppsägning.', 'invalid_field', 400)
    }
    const args = {
      p_company_id: client.company_id, p_customer_id: identity.customer_id, p_identity_id: identity.id,
      p_user_ref: identity.customer_portal_user_id ?? identity.auth_user_id,
      p_account: identity.provider === 'customer_portal_accounts',
      p_api_client_id: client.id, p_key: key, p_action: action,
      p_contract_reference: reference(payload.contract_reference,'contract_reference'),
      p_facility_reference: reference(payload.facility_reference,'facility_reference'),
      p_expected_end: action === 'confirm' ? requireIsoDate(payload.expected_end_date,'expected_end_date') : null,
    }
    const result = await executeIdempotentPortalWrite<Record<string,unknown>>({
      request, companyId: client.company_id, clientId: client.id, customerId: identity.customer_id,
      operation: '/api/v1/customer/termination', payload,
      execute: async () => {
        const {data,error} = await (supabaseService as unknown as Command).rpc('gridex_portal_termination_v1',args)
        if (error?.message === 'termination_scope') throw new ApiInputError('Avtalet hittades inte.', 'contract_not_found', 404)
        if (error?.message === 'termination_date_changed') throw new ApiInputError('Slutdatumet har ändrats. Hämta ett nytt förslag.', 'termination_date_changed', 409)
        if (error?.message === 'support_case_quota_exceeded') throw new ApiInputError('För många ärenden. Försök igen senare.', 'support_quota_exceeded', 429)
        if (error) throw error
        return { statusCode: 200, body: {data:receipt(data)} }
      },
    })
    await logCustomerPortalSuccess({request,client,startedAt,resultCount:1,metadata:{action,idempotency_replay:result.replayed}})
    return customerPortalJson(result.body,{status:result.statusCode})
  } catch (error) {
    const response = handleCustomerPortalRouteError({request,client,startedAt,error})
    if (error instanceof ApiInputError && error.code === 'support_quota_exceeded') response.headers.set('Retry-After','86400')
    return response
  }
}

export const POST = withApiContractRepresentation('customer', submit)
