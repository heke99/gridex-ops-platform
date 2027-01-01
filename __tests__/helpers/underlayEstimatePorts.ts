import type { PGlite } from '@electric-sql/pglite'

/** Actual store preconditions on the minimal billing schema. No administrator, membership or estimate is seeded. */
export async function installUnderlayEstimatePorts(db: PGlite, schema: string) {
  const estimates = schema.match(/^CREATE TABLE gridex_billing_source\.consumption_estimates \([\s\S]*?^\);/m)
  if (!estimates) throw new Error('Missing consumption estimate table')
  await db.exec(`
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean);
    create function public.canonical_actor_is_platform_admin(uuid) returns boolean language sql as $$select false$$;
  `)
  await db.exec(estimates[0])
  for (const name of ['require_underlay_actor_v1', 'underlay_estimate_basis_v1']) {
    const start = schema.indexOf(`CREATE FUNCTION gridex_billing_source.${name}(`)
    const end = schema.indexOf('\nEND $$;', start)
    if (start < 0 || end < 0) throw new Error('Missing underlay guard ' + name)
    await db.exec(schema.slice(start, end + '\nEND $$;'.length))
  }
}
