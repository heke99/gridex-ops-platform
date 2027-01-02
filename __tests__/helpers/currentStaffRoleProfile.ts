import { readFileSync } from 'node:fs'
import { topLevelStatements } from './forwardMigration'

/** Rollernas innehåll i databasen efter den senaste ändringen. Övriga satser i filen rör tabeller som de små proven saknar. */
export const currentStaffRoleProfile = topLevelStatements(readFileSync('supabase/migrations/20270120680651_request_saved_contract_signature.sql', 'utf8'))
  .find(sql => sql.includes('CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1'))!
