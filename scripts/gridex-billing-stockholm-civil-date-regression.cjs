const assert = require('node:assert/strict')
const fs = require('node:fs')

const source = fs.readFileSync('lib/billing/underlayEngine.ts', 'utf8')
const snapshots = fs.readFileSync('lib/billing/underlaySnapshotTimeline.ts', 'utf8')
const intervalSource = fs.readFileSync('lib/billing/underlayIntervals.ts', 'utf8')

const coverage = fs.readFileSync('lib/billing/underlayContractCoverage.ts', 'utf8')
const dates = fs.readFileSync('lib/customer-contracts/operationalDates.ts', 'utf8')
assert.match(source, /import \{[^}]*contractCoversSegment,[^}]*stockholmCivilDate,\s*\} from ["'].\/underlayContractCoverage["']/)
assert.match(source, /import \{ loadSnapshotTimeline, readEffectivePriceTimeline, type PriceTimeline \} from ["'].\/underlaySnapshotTimeline["']/)
assert.match(source, /await loadSnapshotTimeline\(/)
assert.match(snapshots, /import \{ lastIncludedBillingDate, stockholmCivilDate \} from ["'].\/underlayContractCoverage["']/)
assert.match(source, /contractCoversSegment\(contract, entry\.start, entry\.end\)/)
const civilDate = coverage.match(/^export function stockholmCivilDate\([\s\S]*?^}$/m)?.[0] ?? ''
const snapshotTimeline = snapshots.match(/^export async function loadSnapshotTimeline\([\s\S]*?^}$/m)?.[0] ?? ''
const contractCoverage = coverage.match(/^export function contractCoversSegment\([\s\S]*?^}$/m)?.[0] ?? ''
const lastIncludedDate = coverage.match(/^export function lastIncludedBillingDate\([\s\S]*?^}$/m)?.[0] ?? ''
const localBoundary = intervalSource.match(/^export function localDateBoundary\([\s\S]*?^}$/m)?.[0] ?? ''

assert.match(civilDate, /timeZone:\s*["']Europe\/Stockholm["']/)
assert.match(snapshotTimeline, /const date = stockholmCivilDate\(segmentStart\)/)
assert.match(snapshotTimeline, /const lastDate = lastIncludedBillingDate\(segmentEnd\)/)
assert.doesNotMatch(snapshotTimeline, /segment(?:Start|End)\.slice\(0, 10\)/)
// Confirmed starts are converted to Stockholm days by the operational date resolver.
// A planned starts_at is never a substitute for an invalid confirmed start.
assert.match(coverage, /import \{ hasContractStartDate, resolveContractStartDate \} from ["']@\/lib\/customer-contracts\/operationalDates["']/)
assert.match(contractCoverage, /const confirmedStart = resolveContractStartDate\(contract, ["']confirmed["']\)/)
assert.match(contractCoverage, /if \(!confirmedStart && hasContractStartDate\(contract, ["']confirmed["']\)\) return false/)
assert.match(contractCoverage, /const contractStartDate = confirmedStart;/)
assert.match(dates, /export function contractCalendarDate\([\s\S]*?timeZone:\s*["']Europe\/Stockholm["'][\s\S]*?\.format\(instant\)/)
assert.match(dates, /export function resolveContractStartDate\([\s\S]*?for \(const field of fields\[policy\]\)[\s\S]*?return contractCalendarDate\(value\)/)
assert.match(dates, /confirmed:\s*\['actual_start_date', 'actual_start_at', 'confirmed_start_date', 'confirmed_start_at',\s*'grid_owner_confirmed_start_at', 'ediel_confirmed_start_at'\]/)
assert.match(contractCoverage, /contractStartDate > stockholmCivilDate\(segmentStart\)/)
assert.match(contractCoverage, /const contractEndDate = endsAt \? stockholmCivilDate\(endsAt\)/)
// The planned move-out window is tied to a separate market-time proof in 13.7c.
// Check the entire branch when present and keep the civil boundary everywhere else.
if (fs.existsSync('supabase/migrations/20270120577101_planned_move_out_market_day.sql')
    || intervalSource.includes('plannedMarketWindow') || coverage.includes('plannedMarketClose')) {
  assert.match(source, /contractCoversSegment\(contract, entry\.start, entry\.end, Boolean\(plannedMarketWindow\(period\)\)\)/)
  assert.match(contractCoverage, /plannedMarketClose = false,/)
  assert.match(contractCoverage, /const lastDay = plannedMarketClose && contract\.termination_reason === 'move_out'\s*\? new Date\(Number\(\(instantMicros\(segmentEnd\)! - BigInt\(1\)\) \/ BigInt\(1000\)\) \+ 3600000\)\.toISOString\(\)\.slice\(0, 10\)\s*: lastIncludedBillingDate\(segmentEnd\);/)
  assert.match(contractCoverage, /if \(contractEndDate && contractEndDate < lastDay\) return false;/)
} else {
  assert.match(contractCoverage, /if \(contractEndDate && contractEndDate < lastIncludedBillingDate\(segmentEnd\)\) return false;/)
}
assert.match(lastIncludedDate, /const date = stockholmCivilDate\(exclusiveEnd\)/)
assert.match(lastIncludedDate, /instantMicros\(exclusiveEnd\) === instantMicros\(localDateBoundary\(date\)\)\s*\? addDays\(date, -1\)\s*:\s*date/)
assert.match(localBoundary, /return stockholmLocalToUtc\(/)

function stockholmDate(value) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value))
  const get = (type) => parts.find((part) => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

assert.equal(stockholmDate('2026-06-30T22:00:00.000Z'), '2026-07-01', 'CEST month start')
assert.equal(stockholmDate('2026-07-31T22:00:00.000Z'), '2026-08-01', 'CEST exclusive month end')
assert.equal(stockholmDate('2026-11-30T23:00:00.000Z'), '2026-12-01', 'CET month start')
assert.equal(stockholmDate('2026-12-31T23:00:00.000Z'), '2027-01-01', 'CET exclusive month end')

console.log('Billing Stockholm civil-date regression PASS')
