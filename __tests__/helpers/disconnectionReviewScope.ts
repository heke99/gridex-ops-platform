// r4456: C04, C08
import type { PGlite } from '@electric-sql/pglite'

// Äldre prov återanvänder avtals- och punkt-id mellan kunder för att pröva
// avgränsningen. Den aktuella registreringsfunktionen prövar båda relationerna.
export async function seedDisconnectionReviewScope(db: PGlite, contract: string, point: string) {
  await db.exec(`
    CREATE TABLE public.customer_contracts (id uuid, company_id uuid, customer_id uuid);
    CREATE TABLE public.metering_points (id uuid, company_id uuid, customer_id uuid);
    CREATE TABLE public.customer_supply_periods (company_id uuid, customer_id uuid, metering_point_id uuid);
  `)
  await db.query('INSERT INTO customer_contracts SELECT $1, company_id, id FROM customers', [contract])
  await db.query('INSERT INTO metering_points SELECT $1, company_id, id FROM customers', [point])
}
