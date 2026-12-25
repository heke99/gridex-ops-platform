// r4456: 18.1
// TZ=Europe/Stockholm MARKET_DAY=2027-03-31 npx vitest run --config scripts/r4456-market-clock.config.mjs
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const days = ['2027-01-01', '2027-03-31', '2027-04-01', '2027-10-31']
if (!days.includes(process.env.MARKET_DAY) || process.env.TZ !== 'Europe/Stockholm') {
  throw new Error('Ange MARKET_DAY för ett av de fyra provdygnen och TZ=Europe/Stockholm')
}

const core = /^(billing-|invoice-|ediel-canonical-|ediel-prodat-lifecycle\.|ediel-utilts-profiles\.|canonical-onboarding\.|authorization-scope-coverage\.|customer-numbers\.)|journey/
const area = /^(ediel-|r4456-|customer-|onb-|supplier-switch|move-out|canonical-|website-|contract-|signing-|withdrawal-)/
const timing = /time|stockholm|clock|date|edition|deadline|2027|window|timezone|dst-|holiday|month|year|period|calendar|validity|expiry|expire|cutoff|day[s]?-|consum.*hour|midnight/
const suites = readdirSync('__tests__').filter(name =>
  name.endsWith('.test.ts') && (core.test(name) || (area.test(name) && timing.test(name))),
)
export default defineConfig({
  resolve: { alias: { '@': resolve('.') } },
  test: {
    environment: 'node',
    include: suites.map(name => '__tests__/' + name),
    setupFiles: ['__tests__/setup.ts', 'scripts/r4456-market-clock.setup.mjs'],
    hookTimeout: 120_000,
    testTimeout: 120_000,
    maxWorkers: 3,
  },
})
