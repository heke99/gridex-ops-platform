// r4456: J10, J11, V03 (4.2b). Riktiga syntetiska brev och isolerade registeranrop.
import { afterEach, expect, it, vi } from 'vitest'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { matchMeteringPointForInbound } from '@/lib/inbound-mail/inboundMatcher'
import { resolveMeterChangeSourceBirthProfile } from '@/lib/inbound-mail/meterChangeSourceBirthProfile'
import { head, z10 } from './fixtures/prodat-identity'
import { characteristic, line } from './fixtures/prodat-register'
import { guideOrderedFixtureRaw } from './helpers/prodatGuideOrderedFixture'

const points = vi.hoisted(() => ['company-a','company-b','company-c'].map(company_id => ({
  company_id, id:company_id+'-point', metering_point_id:'735123456789012345',
})))
const io = vi.hoisted(() => ({ attempts:vi.fn(), catalog:vi.fn() }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',()=>({ resolveCanonicalRulePack:io.catalog }))
vi.mock('@/lib/supabase/service',()=>({ supabaseService:{
  from(table: string) {
    if (table==='inbound_ediel_match_attempts') return { insert:io.attempts }
    if (table!=='metering_points') throw new Error(table)
    let rows:Record<string,string>[] = points
    return {
      select(){ return this },
      eq(key:string, value:string){ rows=rows.filter(point=>point[key]===value); return this },
      limit(count:number){ return Promise.resolve({ data:rows.slice(0,count), error:null }) },
    }
  },
} }))
afterEach(()=>vi.resetAllMocks())

const days = [['2027-03-31T21:59:59.999Z','E2SE6A','26.A:r3'], ['2027-03-31T22:00:00Z','E2SE7A','27.A:r1']]
it.each(days)('Z02 väljer egen mätpunkt för varje bolag %s', async (receivedAt, version) => {
  const wire = guideOrderedFixtureRaw([...head(),line('1',points[0].metering_point_id,undefined,'9'),
    ...characteristic('Z13','Z22'),['RFF',['LI','OTHER']]], 'Z02').replace('E2SE6A',version)
  for(const point of points) {
    const found = await matchMeteringPointForInbound({ companyId:point.company_id, receivedAt, parsed:parseEdifactPayload(wire) })
    expect(found).toMatchObject({ status:'matched', entityId:point.id, candidates:[point] })
    expect(io.attempts).toHaveBeenLastCalledWith(expect.objectContaining({company_id:point.company_id,matched_entity_id:point.id}))
  }
})

it.each(days)('Z10 bibehåller mottagningstid och styrkt utgåva %s', async (receivedAt, version, originalVersion) => {
  const wire = guideOrderedFixtureRaw(z10(),'Z10').replace("23-DDQ-PRODAT'", "23-DDQ-PRODAT++++1'").replace('E2SE6A',version)
  const run = () => resolveMeterChangeSourceBirthProfile({ receivedAt, rawPayload:wire, applicationReference:'23-DDQ-PRODAT', environment:'test' })
  io.catalog.mockResolvedValue({ unhAssociationCode:version, originalVersion, databaseProfileKey:'PRODAT:Z10:M:'+originalVersion })
  expect(await run()).toMatchObject({ message_received_at:receivedAt, message_version:version, rule_profile_version:originalVersion })
  io.catalog.mockResolvedValue({ unhAssociationCode:'OTHER' })
  await expect(run()).rejects.toThrow('meter_change_birth_association_mismatch')
})
