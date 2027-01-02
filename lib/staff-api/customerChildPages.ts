import type { NextRequest } from 'next/server'
import { ApiInputError } from '@/lib/api/strictRequest'
import { STAFF_CUSTOMER_CHILD_LIMIT } from '@/lib/customers/getCustomerForCompany'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { findStaffCustomer, staffCustomerDetail } from './customers'
import { staffApiJson, withStaffApi } from './http'
import { assertStrictStaffQuery, staffQueryParsingProfile } from './queryPolicy'

type Collection = 'contacts' | 'addresses' | 'sites'
type Params = { params: Promise<{ ref: string }> }

function pageOptions(request: NextRequest) {
  staffQueryParsingProfile(request)
  const params = request.nextUrl.searchParams
  assertStrictStaffQuery(params, ['page', 'page_size'])
  for (const key of params.keys()) {
    if (key !== 'page' && key !== 'page_size') throw new ApiInputError('Okänt sökfält.', 'field_not_allowed', 422, key)
  }
  const page = Number(params.get('page') ?? 1)
  const size = Number(params.get('page_size') ?? STAFF_CUSTOMER_CHILD_LIMIT)
  if (page > 1_000_000) throw new ApiInputError('Sidnumret är för högt.', 'invalid_field', 422, 'page')
  if (size > STAFF_CUSTOMER_CHILD_LIMIT) throw new ApiInputError('För många rader per sida.', 'invalid_field', 422, 'page_size')
  return { page, size, offset: (page - 1) * size }
}

// The same stable order as the V1 card. PostgREST ranges include both ends,
// giving us one extra visible row to detect the next page without a count.
async function readPage(list: Collection, companyId: string, customerId: string, offset: number, size: number) {
  if (list === 'addresses') {
    return supabaseService.rpc('gridex_staff_customer_visible_addresses_v2', {
      p_company_id: companyId, p_customer_id: customerId, p_offset: offset, p_limit: size + 1,
    })
  }
  if (list === 'contacts') {
    return tenantSelect(companyId, 'customer_contacts', 'id,type,name,email,phone,title,is_primary')
      .eq('customer_id', customerId).order('is_primary', { ascending: false })
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + size)
  }
  return tenantSelect(companyId, 'customer_sites', 'id,site_name,facility_id,site_type,status,price_area_code,street,postal_code,city')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + size)
}

export function staffCustomerPage(list: Collection) {
  return async (request: NextRequest, input: Params): Promise<Response> => {
    return withStaffApi(request, { scopes: ['staff_customers.read'], permission: 'customers.read' }, async ctx => {
      const { page, size, offset } = pageOptions(request)
      const customer = await findStaffCustomer(ctx.companyId, (await input.params).ref, ctx.actorUserId)
      const result = await readPage(list, ctx.companyId, customer.id, offset, size)
      if (result.error) throw result.error
      if (!Array.isArray(result.data)) throw new Error('staff_customer_page_invalid')
      const detail = staffCustomerDetail(ctx.companyId, {
        customer, contacts: [], addresses: [], sites: [], [list]: result.data.slice(0, size),
      })
      return staffApiJson({ data: {
        [list]: detail[list],
        pagination: { page, page_size: size, has_more: result.data.length > size },
      } })
    })
  }
}
