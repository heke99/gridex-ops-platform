// r4456: NY.42, NY.44, R5.15
import { expect, it } from 'vitest'
import { A, B, C, consent, db, ends, openPermission, query, revoke, seed, setupHistory, state, withdraws, type Permission } from './helpers/vhHistory'

setupHistory()
const end = '202601020000'
const history = (company = A, facilities?: string[]) => openPermission({ mode: 'S18', company, end, facilities })
async function flags(p: Permission, company = p.company) {
  return query<{ usable: boolean, locked: boolean }>(`select
    gridex_ediel_services.vh_history_usable_v1($2,s.metering_permission_id,s.id) usable,
    gridex_ediel_ack_replay.permission_site_locked_v1(s.company_id,s.id) locked
    from metering_permission_sites s where s.metering_permission_id=$1 order by s.facility_id`, [p.id,company])
}
const allowed = { usable: true, locked: false }, blocked = { usable: false, locked: true }

it('R5.15, NY.42 stänger leveransen och håller historiken användbar även i skrivskyddad transaktion', async () => {
  const p = await history()
  await consent(p)
  expect((await ends(p,p.points,end,'B77')).result).toMatchObject({ applied:true,status:'ended' })
  expect(await query('select state from gridex_vh_history.deliveries where permission_id=$1',[p.id])).toEqual([{ state:'historical_delivery_closed' }])
  await db.exec('begin read only')
  try { expect(await flags(p)).toEqual([allowed]) } finally { await db.exec('rollback') }
  expect((await withdraws(p,p.points,end,'B77')).result.applied).toBe(true)
  expect((await state(p)).status).toBe('active')
  expect(await flags(p)).toEqual([{usable:false,locked:false}])
})
it('NY.42 tillåter bedömning inför nytt medgivande men ingen läsning utan medgivande', async () => {
  const p = await history()
  await consent(p,p.points,{grant:null})
  await ends(p,p.points,end,'B77')
  expect(await flags(p)).toEqual([{usable:true,locked:true}])
})
it('NY.42 skiljer två kundbolag och egen elhandel med samma anläggning', async () => {
  const a = await history(), b = await history(B,a.points), c = await history(C,a.points)
  for (const p of [a,b,c]) {
    const given = await consent(p)
    expect((await ends(p,p.points,end,'B77')).result.applied).toBe(true)
    expect(await flags(p)).toEqual([allowed])
    if (p === b) await revoke(p,given)
  }
  expect(await flags(a,B)).toEqual([{usable:false,locked:false}])
  expect(await flags(a)).toEqual([allowed])
  expect(await flags(b)).toEqual([blocked])
  expect(await flags(c)).toEqual([allowed])
})
it('R5.15 prövar senaste avslut per anläggning', async () => {
  const p = await openPermission({mode:'S18',end,points:2})
  await consent(p)
  await ends(p,[p.points[0]],end,'B77')
  await ends(p,[p.points[1]],end,'B79')
  expect(await flags(p)).toEqual([allowed,blocked])
})
it('NY.42 behåller lås för S17 även vid B77', async () => {
  const p = await openPermission()
  await consent(p)
  expect((await ends(p,p.points,'202701200000','B77')).result.applied).toBe(true)
  expect(await flags(p)).toEqual([blocked])
})
it.each(['deadline','expired','source'])('NY.42 stoppar historik vid %s', async reason => {
  const p = await history()
  const given = await consent(p)
  const {message} = await ends(p,p.points,end,'B77')
  expect(await flags(p)).toEqual([allowed])
  if (reason==='deadline') await seed("update metering_permissions set data_erase_at=statement_timestamp()-interval '1 day' where id=$1",[p.id])
  else if (reason==='expired') await seed("update ediel_data_access_grants set valid_to=statement_timestamp()-interval '1 day' where id=$1",[given.grant])
  else await seed("update ediel_messages set raw_payload=raw_payload||'x' where id=$1",[message])
  await query('select public.gridex_refresh_metering_permission_locks_v1($1)',[p.company])
  expect(await flags(p)).toEqual([blocked])
})
