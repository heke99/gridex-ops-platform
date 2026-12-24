// r4456: GD4, NY.61, PF.17
import { PGlite } from '@electric-sql/pglite'
import { it,expect } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'

it('anger aldrig en delsumma som total vid rättelse av extern delning',async()=>{
  const db=new PGlite()
  try {
    const original=readMigration('20270120410000_production_shared_intervals.sql')
    await db.exec('create schema gridex_production_settings;'+original.slice(original.indexOf('CREATE OR REPLACE FUNCTION gridex_production_settings.self_billing_delta_v1'),original.lastIndexOf('COMMIT;')))
    const line={amountSekExVat:2,vatSek:0,kwh:'4',totalKwh:'5',sharedKwh:'1'}
    const local={...line,unusedSharedKwh:'0.1'}
    const delta=async()=> (await db.query<{d:{lines:unknown[]}}>('select gridex_production_settings.self_billing_delta_v1($1,$2) d',
      [JSON.stringify({lines:[line,local]}),JSON.stringify({lines:[local]})])).rows[0].d
    expect(await delta()).toHaveProperty('unusedSharedKwh')
    await db.exec(readMigration('20270120410006_sharing_delta.sql'))
    const result=await delta()
    expect(result).toMatchObject({sharedKwh:'-1',totalKwh:'-5',kwh:'-4'})
    expect(result.lines[0]).not.toHaveProperty('unusedSharedKwh')
    expect(result).not.toHaveProperty('unusedSharedKwh')
    expect(result.lines[1]).toHaveProperty('unusedSharedKwh','-0.1')
  } finally {await db.close()}
})
