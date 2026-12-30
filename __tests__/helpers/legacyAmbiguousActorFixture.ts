import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'

/** Enbart för den isolerade provdatabasen. Efterlikna ett äldre, tvetydigt
 * ägarskap när ett brev redan kommit in. Behåll regeln om högst en profil per bolag och roll. */
export async function withLegacyActorCollision(
  db: PGlite,
  seed: (sql: string) => Promise<unknown>,
  change: string,
  restore: string,
  exercise: () => Promise<void>,
) {
  const definition = async () => {
    const { rows } = await db.query<{ ddl: string }>(`
      select pg_get_constraintdef(oid) as ddl from pg_constraint
      where conrelid='public.ediel_actor_settings'::regclass
        and conname='ediel_active_production_id_one_owner' and contype='x'`)
    expect(rows).toHaveLength(1)
    return rows[0].ddl
  }
  const ddl = await definition()
  const addressIndex = async () => {
    const { rows } = await db.query<{ ddl: string }>(`
      select indexdef as ddl from pg_indexes where schemaname='public' and tablename='ediel_actor_settings'
        and indexname='ux_ediel_actor_settings_active_actor'`)
    expect(rows).toHaveLength(1)
    return rows[0].ddl
  }
  const index = await addressIndex()
  // De två spärrarna är oberoende. Bevisa att var och en nekar samma kollision.
  await db.exec('drop index public.ux_ediel_actor_settings_active_actor')
  try {
    await expect(seed(change)).rejects.toMatchObject({ code: '23P01', constraint: 'ediel_active_production_id_one_owner' })
  } finally {
    await db.exec(index)
  }
  await db.exec('alter table public.ediel_actor_settings drop constraint ediel_active_production_id_one_owner')
  try {
    await expect(seed(change)).rejects.toMatchObject({ code: '23505', constraint: 'ux_ediel_actor_settings_active_actor' })
    await db.exec('drop index public.ux_ediel_actor_settings_active_actor')
    try {
      await seed(change)
      await exercise()
    } finally {
      await seed(restore)
      await db.exec(index)
    }
  } finally {
    await db.exec('alter table public.ediel_actor_settings add constraint ediel_active_production_id_one_owner ' + ddl)
    expect(await definition()).toBe(ddl)
    expect(await addressIndex()).toBe(index)
  }
}
