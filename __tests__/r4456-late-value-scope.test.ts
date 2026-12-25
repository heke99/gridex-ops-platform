// r4456: NY.42, NY.46
import { expect, it } from 'vitest'
import {
  A, B, C, consent, ends, network, openPermission, provider, publish,
  query, revoke, seed, setupApproval, setupLateValueScope, terminationEvidence, withdraws, type Permission,
} from './helpers/lateValueScope'

setupLateValueScope()
setupApproval()

const closed = '202612100000'
const start = '2026-12-08T23:00:00Z', end = '2026-12-09T23:00:00Z'

async function scope(p:Permission,grant:string,from=start,to=end,company=p.company) {
  return query<{late:boolean,locked:boolean}>(`select gridex_ediel_services.late_value_scope_v1($2,$1,s.id,$3,$4,$5) late,
    gridex_ediel_ack_replay.permission_site_locked_v1(s.company_id,s.id) locked
    from metering_permission_sites s where s.metering_permission_id=$1 order by s.facility_id`,[p.id,company,from,to,grant])
}

it('NY.46 prövar nätets gräns per anläggning och hanterar återtaget avslut',async () => {
  const p = await openPermission({points:2}), {grant} = await publish(p)
  expect((await ends(p,[p.points[0]],closed)).result.applied).toBe(true)
  expect(await scope(p,grant)).toEqual([{late:true,locked:true},{late:false,locked:false}])
  expect((await scope(p,grant,end,'2026-12-10T23:00:00Z'))[0].late).toBe(false)
  expect((await scope(p,grant,start,'2026-12-10T00:00:00Z'))[0].late).toBe(false)
  expect((await scope(p,grant,end,end))[0].late).toBe(false)
  expect((await withdraws(p,[p.points[0]],closed)).result.applied).toBe(true)
  expect((await scope(p,grant))[0]).toEqual({late:false,locked:false})
})
it('NY.42, NY.46 tar emot för låst lagring efter lokal återkallelse och senare nätavslut',async () => {
  const p = await openPermission(), given = await publish(p)
  await revoke(p,given)
  await ends(p,p.points,closed,'B79')
  expect(await scope(p,given.grant)).toEqual([{late:true,locked:true}])
  await query("update ediel_service_assignments set status='ended' where id=$1",[given.assignment])
  expect(await scope(p,given.grant)).toEqual([{late:true,locked:true}])
  await seed("update ediel_service_assignments set scope_basis_version=2 where id=$1",[given.assignment])
  expect(await scope(p,given.grant)).toEqual([{late:false,locked:true}])
})
it('NY.46 godtar inte enbart status eller ett aldrig publicerat återkallat medgivande',async () => {
  const p = await openPermission(), g = await consent(p)
  await seed('update ediel_service_assignments set provider_actor_id=$1,dso_actor_id=$2 where id=$3',[provider[A],network,g.assignment])
  await ends(p,p.points,closed)
  expect((await scope(p,g.grant))[0].late).toBe(false)
  await revoke(p,g)
  expect((await scope(p,g.grant))[0].late).toBe(false)
})
it('NY.46 skiljer egen elhandel och två kundbolag trots samma anläggning',async () => {
  const a = await openPermission(), own = await publish(a)
  await ends(a,a.points,closed)
  for (const company of [B,C]) {
    const p = await openPermission({company,facilities:a.points}), other = await publish(p)
    expect(await scope(p,other.grant)).toEqual([{late:false,locked:false}])
    await ends(p,p.points,closed)
    expect(await scope(p,other.grant)).toEqual([{late:true,locked:true}])
    expect((await scope(a,own.grant,start,end,company))[0].late).toBe(false)
    expect((await scope(p,own.grant))[0].late).toBe(false)
  }
})
it.each(['Z14','Z15'])('NY.46 verifierar %s även efter avslutet',async code => {
  const p = await openPermission(), {grant} = await publish(p)
  await ends(p,p.points,closed)
  expect((await scope(p,grant))[0].late).toBe(true)
  await seed(`update ediel_messages set raw_payload=raw_payload||'x'
    where id=(select case when $2='Z14' then inbound_z14_message_id else inbound_z15_message_id end from metering_permissions where id=$1)`,[p.id,code])
  expect((await scope(p,grant))[0].late).toBe(false)
})
it('NY.46 hanterar också historiska perioder efter avslutad leverans',async () => {
  const p = await openPermission({mode:'S18',end:'202701020000'}), {grant} = await publish(p)
  await ends(p,p.points,'202701020000','B77')
  expect((await scope(p,grant))[0].late).toBe(true)
})

it('NY.42, NY.46 använder styrkt lokal gräns före och efter nätets senare avslut',async () => {
  const p = await openPermission(), given = await publish(p)
  await revoke(p,given,start)
  const before = '2026-12-07T23:00:00Z'
  expect(await scope(p,given.grant,before,start)).toEqual([{late:true,locked:true}])
  expect(await scope(p,given.grant)).toEqual([{late:false,locked:true}])
  expect((await ends(p,p.points,closed,'B79')).result.applied).toBe(true)
  expect(await scope(p,given.grant,before,start)).toEqual([{late:true,locked:true}])
  expect(await scope(p,given.grant)).toEqual([{late:false,locked:true}])
})
it('NY.42 avgränsar tidigare uppdrag med verifierad grund på rätt version',async () => {
  const p = await openPermission(), given = await publish(p)
  await terminationEvidence(given,'B80',{version:2,at:start})
  await terminationEvidence(given,'B80',{at:end})
  await query('select public.gridex_refresh_metering_permission_locks_v1($1)',[p.company])
  expect(await scope(p,given.grant)).toEqual([{late:true,locked:true}])
  expect(await scope(p,given.grant,end,'2026-12-10T23:00:00Z')).toEqual([{late:false,locked:true}])
})
it('NY.46 kräver publiceringsjournal även när båda posterna finns i historiken',async () => {
  const p = await openPermission(), given = await publish(p)
  await revoke(p,given)
  expect((await scope(p,given.grant))[0].late).toBe(true)
  await seed("delete from gridex_service_administration.commands where company_id=$1 and input->>'grantId'=$2 and input->>'action'='publish_grant'",[p.company,given.grant])
  expect((await scope(p,given.grant))[0].late).toBe(false)
})
