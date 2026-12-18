import { expect, it } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { utiltsOwnerCompany } from './helpers/utiltsCanonicalOwnerIo'
import { declareFixtureE66Request, declaredFixtureE73Rpc, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'

it.each([
  ['DGI', 'DDQ', 'S'],
  ['DDQ', 'DGI', 'T'],
] as const)('uses sent %s despite received %s in series %s', async (sent, received, series) => {
  const message = {
    company_id: utiltsOwnerCompany, environment: 'test', message_code: 'E66',
    application_reference: `23-${received}-E66-${series}`,
    raw_payload: "UNH+1+UTILTS:D:02B:UN:E5SE5A'\nIDE+24+REPLY'\nUNT+3+1'",
  } as EdielMessageRow
  declareFixtureE66Request(message, {}, undefined, sent)
  const scope = {
    p_company_id: utiltsOwnerCompany, p_environment: 'test', p_actor_user_id: UTILTS_FIXTURE_ACTOR,
  }
  const match = await declaredFixtureE73Rpc('gridex_match_e66_to_sent_e73_reference_v1', {
    ...scope, p_reference: 'SYNTHETIC-E73-JULY',
  })
  expect(match?.data).toEqual(['request-a'])
  const result = await declaredFixtureE73Rpc('gridex_read_sent_e73_period_v1', {
    ...scope, p_request_id: 'request-a',
  })
  expect(result?.data).toMatchObject({
    replyBinding: {
      companyId: utiltsOwnerCompany, environment: 'test', requestId: 'request-a',
      role: sent, applicationReference: `23-${sent}-E66-${series}`,
      legalSender: '21660', legalReceiver: '91100',
    },
  })
})
