// Type-only input for tsc. Same unparameterized client as lib/supabase/service.ts.
// No calls to the factory, no connection or settings.
import { createClient } from '@supabase/supabase-js'
const clientType = () => createClient('', '', { auth: {
  persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
} })
export declare const supabaseService: ReturnType<typeof clientType>
