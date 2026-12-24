// En databas som byggs från grunden har en extra tom rad i canonical_transition_ediel_production.
// 20261231883000 ska ge den samma form som i produktion och ändå stanna för allt annat.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const md5 = (text: string) => createHash('md5').update(text).digest('hex')
const KNOWN = '42c51eb969a6445eb37197e4689b695a'
const migration = readFileSync('supabase/migrations/20261231883000_ediel_production_one_way_live.sql', 'utf8')
const step = migration.match(/^DO \$blank_line\$[\s\S]*?^END \$blank_line\$;/m)![0]
const guard = migration.match(/^DO \$migration\$[\s\S]*?^END \$migration\$;/m)![0]
const known = readFileSync('supabase/migrations/20261221400400_prod_schema_convergence_functions.sql', 'utf8')
  .split('public.canonical_transition_ediel_production(p_company_id uuid')[1].match(/AS (\$\w*\$)([\s\S]*?)\1/)![2]
const lines = known.split('\n')
const withBlank = (at: number) => [...lines.slice(0, at), '', ...lines.slice(at)].join('\n')
const blank = lines.findIndex((_, at) => md5(withBlank(at)) === '5635d1e249c0ad538c632094fe6b1553')
const clean = withBlank(blank)
const types = '(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)'

async function run(body: string) {
  const db = new PGlite()
  await db.exec(`set check_function_bodies = off; create role service_role;
    create function public.canonical_transition_ediel_production(p_company_id uuid,p_target_state text,p_expected_state_version bigint,p_configuration_snapshot_id uuid,
      p_readiness_check_id uuid,p_dry_run_id uuid,p_reason text,p_actor_user_id uuid,p_idempotency_key text)
      returns jsonb language plpgsql security definer set search_path = '' as $body$${body}$body$;
    revoke all on function public.canonical_transition_ediel_production${types} from public;
    grant execute on function public.canonical_transition_ediel_production${types} to service_role`)
  const read = async () => (await db.query<{ src: string, meta: unknown }>(
    `select prosrc src, to_jsonb(p)-'prosrc' meta from pg_proc p where proname='canonical_transition_ediel_production'`)).rows[0]
  const before = await read()
  await db.exec(step)
  return { db, before, after: await read() }
}

it('uses the two real variants', () => {
  expect(md5(known)).toBe(KNOWN)
  expect(blank).toBeGreaterThan(0)
  expect(clean.replace(/\n{3,}/g, '\n\n')).toBe(known)
})
it('gives a database built from scratch the same body as production, with the same owner and grants', async () => {
  const { before, after } = await run(clean)
  expect(md5(before.src)).not.toBe(KNOWN)
  expect(md5(after.src)).toBe(KNOWN)
  expect(after.meta).toEqual(before.meta)
})
it('leaves production and unknown bodies alone, and the guard still stops an unknown body', async () => {
  expect((await run(known)).after.src).toBe(known)
  const changed = clean.replace('begin', 'begin\n\n\n  perform 1;')
  const { db, after } = await run(changed)
  expect(after.src).toBe(changed)
  await expect(db.exec(guard)).rejects.toThrow('production_activation_predecessor_required:public.canonical_transition_ediel_production')
})
