// Bolag och personer med verkliga medlemskap och behörigheter ovanpå hela supabase/schema.sql, så att
// databasens egna behörighetsfunktioner avgör. Schemafångsten saknar rader i behörighetskatalogen.
import type { PGlite } from '@electric-sql/pglite'

export type Person = { id: string; company: string; name: string; email: string; permissions: readonly string[]; admin?: boolean }

/** Kör utan triggrar, som annan referensdata i proven. */
export async function seedRows(db: PGlite, sql: string): Promise<void> {
  await db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
}

export async function seedCompanyPeople(db: PGlite, companies: ReadonlyArray<{ id: string; name: string; contact?: string }>, people: readonly Person[]): Promise<void> {
  const keys = [...new Set(people.flatMap(person => person.permissions))]
  await seedRows(db, [
    ...keys.map(key => `insert into permissions(key,name) values ('${key}','${key}') on conflict do nothing`),
    ...companies.map(company => `insert into companies(id,name,status,operations_contact) values ('${company.id}','${company.name}','active','${JSON.stringify(company.contact ? { email: company.contact } : {})}')`),
    ...companies.map(company => `insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${company.id}','email_outbound',true,'ready')`),
    ...people.flatMap(person => [
      `insert into auth.users(id,email,email_confirmed_at) values ('${person.id}','${person.email}',now())`,
      `insert into user_profiles(id,email,full_name,user_status) values ('${person.id}','${person.email}','${person.name}','active')`,
      `insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${person.company}','${person.id}','active',true,now(),'operations')`,
      ...person.permissions.map(key => `insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${person.id}','${person.company}',id,key,'allow','active',true from permissions where key='${key}'`),
    ]),
  ].join(';'))
}
