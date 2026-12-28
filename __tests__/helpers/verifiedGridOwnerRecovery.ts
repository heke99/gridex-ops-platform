import type { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { runFullActorAutoReadiness } from '@/lib/ediel/operations/actorAutoReadiness'
import { runGridOwnerReadinessCompletion, runGridOwnerVerificationBackfill } from '@/lib/grid-owners/verification'
import { AGENT_CLIENTS } from './productionActivationDatabase'

type Fixture = {
  database(): PGlite
  imported(input: { sync?: boolean; addUtilts?: boolean; family?: string }): Promise<{ actor: string; id: string }>
  verify(actor: string): Promise<unknown>
  owners(id: string): Promise<Record<string, unknown>[]>
}

export function registerOwnerRecoveryCases({ database, imported, verify, owners }: Fixture) {
  const b = AGENT_CLIENTS[1].company
  const cycle = async () => {
    expect(await runFullActorAutoReadiness()).toMatchObject({ ok: true })
    expect(await runGridOwnerReadinessCompletion('manual')).toMatchObject({ ok: true })
    expect(await runGridOwnerVerificationBackfill('manual')).toMatchObject({ ok: true })
  }
  const enabled = { verified_for_customer_flow: true, supplier_switch_ready: true, utilts_ready_for_metering_flow: true }
  const held = { verified_for_customer_flow: false, supplier_switch_ready: false, utilts_ready_for_metering_flow: false }

  it('återställer gemensam nätägare efter löst konflikt och bevarar B:s lokala spärr', async () => {
    const db = database()
    const { actor, id } = await imported({ addUtilts: true })
    await verify(actor)
    const [owner] = await owners(id)
    expect(owner).toMatchObject(enabled)
    await db.query(`insert into actor_registry_conflicts(company_id,actor_id,grid_owner_id,conflict_type,title,message)
      values ($1,$2,null,'manual','B','B'),(null,null,$3,'manual','Gemensam','Gemensam')`, [b, actor, owner.id])
    await cycle()
    expect((await owners(id))[0]).toMatchObject(held)
    await db.query("update actor_registry_conflicts set status='resolved' where grid_owner_id=$1 and company_id is null", [owner.id])
    await cycle()
    expect((await owners(id))[0]).toMatchObject(enabled)
    expect((await db.query('select status from actor_registry_conflicts where company_id=$1 and actor_id=$2', [b, actor])).rows)
      .toEqual([{ status: 'open' }])
    expect((await db.query(`select id from grid_owner_verification_reviews where grid_owner_id=$1
      and status='open' and severity='blocking'`, [owner.id])).rows).toEqual([])
  }, 60_000)

  it('återställer gemensam nätägare efter förnyat certifikat utan att röra bolagets egen rad', async () => {
    const db = database()
    const { actor, id } = await imported({ addUtilts: true })
    await verify(actor)
    await db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id)
      values ($1,$2,'Lokalt',$3,$3)`, [b, actor, id])
    const own = (await owners(id))[1]
    await db.query("update platform_actor_certificates set valid_to=now()-interval '1 hour',status='expired' where actor_id=$1", [actor])
    await cycle()
    expect((await owners(id))[0]).toMatchObject({ ...held, utilts_ready_for_metering_flow: true })
    await db.query("update platform_actor_certificates set valid_to=now()+interval '60 days',status='valid' where actor_id=$1", [actor])
    await cycle()
    const [global, local] = await owners(id)
    expect(global).toMatchObject(enabled)
    expect(local).toEqual(own)
  }, 60_000)

  it('bevarar manuella ärenden och stoppar två gemensamma träffar på samma Ediel-id', async () => {
    const db = database()
    const disputed = await imported({ addUtilts: true })
    const duplicate = await imported({ addUtilts: true })
    await verify(disputed.actor)
    await verify(duplicate.actor)
    const [owner] = await owners(disputed.id)
    await db.query(`insert into grid_owner_verification_reviews(grid_owner_id,platform_market_actor_id,issue_type,severity,status)
      values ($1,$2,'unresolved_duplicate','blocking','open'),($1,$2,'needs_route','blocking','acknowledged')`, [owner.id, disputed.actor])
    await db.query(`insert into grid_owners(name,owner_code,ediel_id) values ('Annat provnät','ANNAT',$1)`, [duplicate.id])
    await cycle()
    expect((await owners(disputed.id))[0]).toMatchObject(held)
    expect((await db.query(`select issue_type,status from grid_owner_verification_reviews
      where grid_owner_id=$1 and not (metadata ? 'backfill_source') order by issue_type`, [owner.id])).rows)
      .toEqual([{ issue_type: 'needs_route', status: 'acknowledged' }, { issue_type: 'unresolved_duplicate', status: 'open' }])
    const matches = await owners(duplicate.id)
    expect(matches).toHaveLength(2)
    expect(matches.every(row => !row.verified_for_customer_flow && !row.supplier_switch_ready)).toBe(true)
    expect((await db.query(`select id from grid_owner_verification_reviews where grid_owner_id in
      (select id from grid_owners where ediel_id=$1) and status='open' and issue_type='unresolved_duplicate'
      and severity='blocking'`, [duplicate.id])).rows.length).toBeGreaterThan(0)
  }, 60_000)

  it.each([true, false])('håller UTILTS-adress skild från PRODAT före verifiering, PRODAT finns = %s', async hasProdat => {
    const db = database()
    const { actor, id } = await imported(hasProdat ? { sync: false, addUtilts: true } : { sync: false, family: 'UTILTS' })
    await db.query(`update platform_actor_routes set updated_at=clock_timestamp()+interval '1 second'
      where actor_id=$1 and message_family='UTILTS'`, [actor])
    expect(await runGridOwnerReadinessCompletion('manual')).toMatchObject({ ok: true })
    const mail = hasProdat ? `inbox${id}@nat.test` : null
    const [newOwner] = await owners(id)
    expect.soft(newOwner.communication_email).toBe(mail)
    expect.soft(newOwner.email).toBeNull()
    expect.soft((await db.query('select communication_email from platform_grid_owners where market_actor_id=$1', [actor])).rows)
      .toEqual([{ communication_email: mail }])
    await verify(actor)
    expect((await owners(id))[0]).toMatchObject({ utilts_ready_for_metering_flow: true, supplier_switch_ready: hasProdat })
    expect((await db.query('select id from grid_owner_contact_channels where grid_owner_id=$1', [newOwner.id])).rows).toEqual([])
  }, 60_000)
}
