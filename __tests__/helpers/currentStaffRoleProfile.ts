import { readFileSync } from 'node:fs'
import { topLevelStatements } from './forwardMigration'

/** Rollernas innehåll i databasen efter den senaste ändringen. Övriga satser i filen rör tabeller som de små proven saknar. */
export const currentStaffRoleProfile = topLevelStatements(readFileSync('supabase/migrations/20270120680762_customer_service_registers_customers.sql', 'utf8'))
  .find(sql => sql.includes('CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1'))!
