import { functionDdl, tableDdl } from './canonicalPgliteSchema'

/**
 * Den riktiga prövningen av plattformens administratör med de tabeller den läser, och bolagets medlemmar. För prov som bara
 * lägger in enstaka funktioner ur schema.sql. Tabellerna är tomma: ingen är administratör eller medlem.
 */
export const platformAdminCheckDdl = () => `
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE TABLE auth.users (id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
  ${['company_memberships', 'user_profiles', 'admin_users', 'user_roles', 'roles'].map(name => tableDdl('public.' + name)).join('\n')}
  ${['gridex_normalize_platform_role', 'canonical_actor_is_platform_admin'].map(name => functionDdl('public.' + name)).join('\n')}`
