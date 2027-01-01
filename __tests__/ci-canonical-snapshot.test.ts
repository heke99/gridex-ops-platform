import { expect, it } from 'vitest'
import setup from '../scripts/ci-canonical-snapshot'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

it('opens independent copies of the schema without sharing writes', async () => {
  const cleanup = process.env.GRIDEX_VITEST_BASE_IMAGE ? undefined : await setup()
  try {
    expect(process.env.GRIDEX_VITEST_BASE_IMAGE).toBeTruthy()
    for (let i = 0; i < 2; i++) {
      const db = await createFullCanonicalDatabase()
      try {
        expect((await db.query("SELECT current_setting('search_path') AS path, count(*)::int AS n FROM public.companies")).rows)
          .toEqual([{ path: 'public, extensions', n: 0 }])
        await db.exec('CREATE TABLE public.ci_copy_probe(id integer primary key)')
      } finally { await db.close() }
    }
  } finally { cleanup?.() }
}, 300_000)
