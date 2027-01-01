import { createRequire } from 'node:module'
import * as vitest from 'vitest'

// The four pages import thousands of modules. Compile them once in this
// isolated worker instead of retaining the entire Vite transform graph.
createRequire(import.meta.url)('./worker.cjs')(vitest)
