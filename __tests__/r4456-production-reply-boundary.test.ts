// r4456: PM.14, NY.61. Request coverage must not change the original ACK/Seen decisions.
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

const original = {
  'gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)':
    // 20270120653201 och 20270120661021 ändrade den här funktionen senare. Deras prov jämför svaren före och efter.
    'd951762b3a095f13cc79f49e3bbef0d273a95e6cee4dfa9d8d37ac755583c613',
  'gridex_e66_intake.read_mixed_e73_evidence_v1(uuid,text,uuid,uuid,text)':
    '5fc6e9a860f6f4e7e7864ab5c0746ab26c7216ea3dacc7652ac3b1e9d641cf86',
  'gridex_e66_intake.mixed_e66_seen_proof_v1(gridex_e66_intake.work)':
    '9b115248f0cd22bdbaf16528f495ab1ef2bd09ecdea3aea77d9e02f2bc164210',
  'gridex_e66_intake.read_mixed_e73_ide_readiness_v1(uuid,text,uuid,uuid,text)':
    '953aa60a09646c37ac4a2f0a05738be0fe16fabc7da3ac5c7c5cfff73a1164c3',
}

it('preserves all four protected functions and their permissions across production request migrations', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    await applyForwardMigration(db, '20261229600000_ediel_production_request_coverage')
    await applyForwardMigration(db, '20261229700000_ediel_production_mixed_reply')
    const snapshot = async () => (await db.query<{signature:string, digest:string, attributes:unknown}>(`
      select signature, encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') digest,
        to_jsonb(p)-'prosrc' attributes
      from unnest($1::text[]) signature join pg_proc p on p.oid=signature::regprocedure
      order by signature`, [Object.keys(original)])).rows
    const before = await snapshot()
    expect(Object.fromEntries(before.map(row => [row.signature,row.digest]))).toEqual(original)
    for (const migration of [
      '20270120312000_production_daily_watch',
      '20270120312001_production_request_coverage',
      '20270120312002_production_withdrawal_review',
      '20270120312003_production_partial_review',
      '20270120312004_production_sealed_reader',
    ]) {
      await applyForwardMigration(db, migration)
      expect(await snapshot(), migration).toEqual(before)
    }
  } finally { await db.close() }
}, 180_000)
