import {defineConfig} from 'vitest/config'

// Native SQL-only suite against an owned local Postgres (GRIDEX_NATIVE_DB_URL,
// default the local Supabase DB). Every case is a rolled-back transaction.
export default defineConfig({test:{environment:'node',
 include:['scripts/db-session-and-ack-response-hardening-native.test.ts'],
 testTimeout:60000,fileParallelism:false,
}})
