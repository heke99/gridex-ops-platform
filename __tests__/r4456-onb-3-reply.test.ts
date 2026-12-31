// r4456: NY.56
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Database } from '@/supabase/database.types'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { manualVerifiedMail } from './helpers/manualVerifiedMail'
import { extractCaseReference, ingestManualInboundEmail } from '@/lib/inbound-mail/manualInboundIngestion'
import { resolveManualInboundCorrelation } from '@/lib/inbound-mail/manualInboundCorrelation'
import { getManualMailReviewQueue } from '@/lib/inbound-mail/manualMailReviewQueue'
import { extractManualFacilityFields } from '@/lib/customer-operations/manualFacilityResponseParser'

const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => io.db.client.from(table),
  rpc: async (name: string) => {
    if (name !== 'gridex_manual_inbound_source_retired_v1') throw Error(name)
    return { data: false, error: null }
  },
} }))

const fromEmail = 'kontakt@nat.example.test'
const mailbox = 'ombud@example.test'
const requests = ['alfa','beta','gridex'].map((company_id,i) => ({
  company_id, id:'request-'+company_id, case_reference:'GX-FIR-ABCDEF1'+i, status:'waiting_manual_response',
  customer_id:'customer-'+company_id,customer_site_id:'site-'+company_id,grid_owner_id:'owner',
  request_type:'grid_contract_information',recipient_email:fromEmail,
}))

beforeEach(() => {
  vi.stubGlobal('fetch', () => { throw Error('Inga externa anrop') })
  vi.stubEnv('MANUAL_MAIL_AI_ENABLED','0')
  io.db = createFakeDb({
    grid_owner_information_requests: requests,
    customer_sites: requests.map(r => ({ id:r.customer_site_id,company_id:r.company_id,customer_id:r.customer_id,grid_owner_id:'owner' })),
    grid_owner_contact_channels: [{ email:fromEmail, company_id:null, grid_owner_id:'owner',is_enabled:true,is_verified:true,verified_at:'2026-01-01' }],
    grid_owners: [{ id:'owner',is_active:true,platform_market_actor_id:'network' }],
    platform_market_actors: [{ id:'network',status:'active',match_status:'verified' }],
    platform_actor_roles: [{ actor_id:'network',actor_role:'grid_owner',is_active:true }],
  })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

// Den lokala databasporten tolkar köfrågans två IN-villkor för inkomna svar.
async function centralQueue() {
  const columns = [
    'id','company_id','customer_id','request_id','customer_site_id','resolution_status','processing_state',
    'from_email','to_email','subject','received_at','extracted_payload',
  ] satisfies Array<keyof Database['public']['Views']['gridex_manual_mail_review_v1']['Row']>
  const from = vi.fn((table: string) => {
    expect(table).toBe('gridex_manual_mail_review_v1')
    let states: RegExpMatchArray[] = []
    const query = {
      select(fields: string) {
        expect(fields.split(',').sort()).toEqual([...columns].sort())
        return query
      },
      order: () => query,
      or(filter: string) {
        states = [...filter.matchAll(/(?:^|,)(resolution_status|processing_state)\.in\.\(([^)]+)\)/g)]
        return query
      },
      range(start: number, end: number) {
        // Vyn hämtar köfält från inkomna svar. Dessa fall prövar status, inte tolkningsunderlaget.
        const rows = io.db.tables.manual_inbound_messages
          .filter(row => states.some(([,key,values]) => values.split(',').includes(String(row[key]))))
          .map(row => Object.fromEntries(columns.map(key => [key, key === 'extracted_payload' ? {} : row[key]])))
        return { data:rows.slice(start,end+1),count:rows.length,error:null }
      },
    }
    return query
  })
  const result = await getManualMailReviewQueue({from} as never,{})
  expect(from).toHaveBeenCalledTimes(1)
  return result
}

it('knyter en entydig ärendereferens till rätt bolag trots gemensam adress och samma nätföretag', async () => {
  for (const r of requests) {
    const subject = 'Re: '+r.case_reference
    const match = await resolveManualInboundCorrelation({email:{mailbox,fromEmail},caseReference:extractCaseReference({subject}),
      normalizedText:subject,extracted:extractManualFacilityFields('')})
    expect(match).toMatchObject({resolutionStatus:'matched',companyId:r.company_id,requestId:r.id,customerId:r.customer_id,senderCredible:true})
  }
})

it.each([
  ['utan referens','Re: Förfrågan',true,null],
  ['med bolagskonflikt','Re: '+requests[0].case_reference,true,'gridex'],
  ['med okänd referens','Re: GX-FIR-ABCDEF99',true,null],
  ['utan verifierad avsändare','Re: '+requests[0].case_reference,false,null],
] as const)('lägger svaret %s i central kö utan bolag, kund eller ärende', async (_,subject,verified,mailboxCompanyId) => {
  const result = await ingestManualInboundEmail({mailbox,mailboxCompanyId,fromEmail,subject,bodyText:'Tack för frågan.',
    providerMessageId:'reply@example.test',senderVerification:verified ? manualVerifiedMail(fromEmail) : undefined})
  expect(result).toMatchObject({companyId:null,customerId:null,requestId:null,processingState:'needs_review'})
  expect((await centralQueue()).rows).toMatchObject([{id:result.inboundId,company_id:null,customer_id:null,request_id:null}])
  expect(io.db.tables.inbound_operation_events).toMatchObject([{source_id:result.inboundId,company_id:null,customer_id:null,business_object_id:null}])
  expect(io.db.tables.grid_owner_information_requests).toEqual(requests)
})
