import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Runs the real forward migration 20261207300000 in PGlite against the exact
// platform_table_classification DDL from supabase/schema.sql and a handful of
// stand-in public tables. Seeds model the three live shapes: staging (rows
// missing), production (2026-09-02 seed values) and a clean replay (rows
// already corrected by 20261001230000).
const migration = readFileSync(
  'supabase/migrations/20261207300000_classify_unclassified_live_public_tables.sql',
  'utf8',
)
const schema = readFileSync('supabase/schema.sql', 'utf8')

function captured(pattern: RegExp) {
  const found = schema.match(pattern)?.[0]
  if (!found) throw new Error('Missing captured SQL: ' + pattern.source)
  return found
}

const classificationDdl = captured(/CREATE TABLE public\.platform_table_classification \([\s\S]*?\n\);/)
const classificationPk = captured(
  /ALTER TABLE ONLY public\.platform_table_classification\s+ADD CONSTRAINT platform_table_classification_pkey PRIMARY KEY \(table_name\);/,
)

const SEED_RATIONALE = 'Seeded from observed schema shape during the 2026-09-02 tenant isolation remediation.'
const SEED_BY = 'migration:platform_table_classification'
const UPO_MIXED = {
  kind: 'mixed',
  rationale: 'Holds company-scoped overrides and platform-wide user denies.',
  null_company_meaning:
    'NULL = a platform-wide deny for this user, applied in every company. Enforced by check user_permission_overrides_global_deny_only: a NULL-company row can never grant.',
}
const INBOUND_MIXED = {
  kind: 'mixed',
  rationale: 'Inbound operation events are recorded before tenant resolution; holds unresolved and tenant-resolved rows.',
  null_company_meaning:
    'NULL = tenant not yet resolved (tenant_resolution_status ambiguous/unmatched/ignored); same meaning as inbound_email_messages.',
}
const FIXED_AT = '2026-10-01T23:00:00.000Z'

type Row = {
  table_name: string
  kind: string
  rationale: string
  null_company_meaning: string | null
  classified_at: Date
  classified_by: string
}

let db: PGlite

async function rows(): Promise<Record<string, Row>> {
  const result = await db.query<Row>('select * from public.platform_table_classification order by table_name')
  return Object.fromEntries(result.rows.map((r) => [r.table_name, r]))
}

async function seed(
  table: string,
  kind: string,
  rationale: string,
  meaning: string | null,
  by: string,
) {
  await db.query(
    `insert into public.platform_table_classification
       (table_name, kind, rationale, null_company_meaning, classified_at, classified_by)
     values ($1, $2, $3, $4, $5, $6)`,
    [table, kind, rationale, meaning, FIXED_AT, by],
  )
}

async function migrate() {
  await db.exec(migration)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create table public.user_permission_overrides (id uuid primary key, user_id uuid not null, company_id uuid, effect text not null);
    create table public.admin_users (id uuid primary key, user_id uuid not null);
    create table public.inbound_operation_events (id uuid primary key, company_id uuid);
  `)
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.exec('drop table if exists public.platform_table_classification')
  await db.exec(classificationDdl)
  await db.exec(classificationPk)
})

describe('20261207300000 classify unclassified live public tables', () => {
  it('staging shape: inserts user_permission_overrides as mixed with the 20261001230000 decision and admin_users with production values', async () => {
    await migrate()
    const after = await rows()

    expect(after.user_permission_overrides).toMatchObject({ ...UPO_MIXED, classified_by: 'migration' })
    expect(after.admin_users).toMatchObject({
      kind: 'platform_shared',
      rationale: SEED_RATIONALE,
      null_company_meaning: null,
      classified_by: 'migration',
    })
    expect(after.inbound_operation_events).toMatchObject({ ...INBOUND_MIXED, classified_by: 'migration' })
    // Repo tables that do not exist in the target database are skipped.
    expect(after.actor_registry_conflicts).toBeUndefined()
    expect(Object.keys(after).sort()).toEqual([
      'admin_users',
      'inbound_operation_events',
      'platform_table_classification',
      'user_permission_overrides',
    ])
  })

  it('production shape: corrects the stale platform_shared seed row of user_permission_overrides to mixed and keeps admin_users', async () => {
    await seed('user_permission_overrides', 'platform_shared', SEED_RATIONALE, null, SEED_BY)
    await seed('admin_users', 'platform_shared', SEED_RATIONALE, null, SEED_BY)
    const before = await rows()

    await migrate()
    const after = await rows()

    expect(after.user_permission_overrides).toMatchObject({ ...UPO_MIXED, classified_by: 'migration' })
    expect(after.admin_users).toEqual(before.admin_users)
  })

  it('replay shape: a user_permission_overrides row already mixed by 20261001230000 is left byte-identical', async () => {
    await seed(
      'user_permission_overrides',
      UPO_MIXED.kind,
      UPO_MIXED.rationale,
      UPO_MIXED.null_company_meaning,
      'migration:20261001230000',
    )
    const before = await rows()

    await migrate()
    const after = await rows()

    expect(after.user_permission_overrides).toEqual(before.user_permission_overrides)
  })

  it('only the platform_shared value is corrected; any other user_permission_overrides classification is kept', async () => {
    await seed('user_permission_overrides', 'tenant', 'Deliberate operator decision.', null, 'operator')
    const before = await rows()

    await migrate()

    expect((await rows()).user_permission_overrides).toEqual(before.user_permission_overrides)
  })

  it('is idempotent: a second run changes nothing in any shape', async () => {
    await seed('user_permission_overrides', 'platform_shared', SEED_RATIONALE, null, SEED_BY)
    await seed('inbound_operation_events', 'tenant', SEED_RATIONALE, null, SEED_BY)

    await migrate()
    const first = await rows()
    await migrate()
    const second = await rows()

    expect(second).toEqual(first)
    expect(second.user_permission_overrides).toMatchObject(UPO_MIXED)
    expect(second.inbound_operation_events).toMatchObject(INBOUND_MIXED)
    expect(second.admin_users).toMatchObject({ kind: 'platform_shared' })
  })

  it('inbound_operation_events correction is unchanged: only the seed-derived tenant row becomes mixed', async () => {
    await seed('inbound_operation_events', 'tenant', SEED_RATIONALE, null, SEED_BY)
    await migrate()
    expect((await rows()).inbound_operation_events).toMatchObject({ ...INBOUND_MIXED, classified_by: 'migration' })

    await db.exec('truncate public.platform_table_classification')
    await seed('inbound_operation_events', 'tenant', 'Deliberate operator decision.', null, 'operator')
    const deliberate = await rows()
    await migrate()
    expect((await rows()).inbound_operation_events).toEqual(deliberate.inbound_operation_events)
  })
})
