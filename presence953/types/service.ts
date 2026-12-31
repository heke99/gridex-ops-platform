import { createClient } from '@supabase/supabase-js'
export const supabaseService = createClient('https://synthetic.invalid', 'synthetic')
