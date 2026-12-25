// r4456: NY.68, R5.18
//
// Vem som avslutar ett avtal vet bara den som anropar. En avtalshändelse utan angiven orsak kan vara kundens flytt, byte eller
// ånger, så databasen får inte stoppa den. Därför räknas varje anrop i koden som kan avsluta ett avtal. Kommer det ett nytt
// måste det först fråga companyEndingRefusal (NY.68) och sedan skrivas in här.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const ENDING_FUNCTIONS = ['gridex_archive_customer_v1', 'gridex_end_customer_keep_switch_v1', 'gridex_close_customer_lifecycle_v1', 'gridex_register_customer_lifecycle_decision_v1', 'gridex_record_customer_contract_event_v1', 'gridex_end_customer_on_request_v1']
// Händelser som inte avslutar ett avtal. En händelse som inte står här räknas.
const HARMLESS = ['signature_requested', 'signature_failed', 'signature_retry_requested', 'signed', 'activated', 'updated', 'created', 'termination_notice_received']

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
  ? entry.name === 'node_modules' ? [] : files(join(dir, entry.name))
  : /\.(ts|tsx|mts|js|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) && !/database\.types/.test(entry.name) ? [join(dir, entry.name)] : [])

/** Anrop som kan avsluta ett avtal, till exempel "addCustomerContractEvent terminated". */
export function endingCalls(source: string): string[] {
  const named = ENDING_FUNCTIONS.flatMap(name => Array.from(source.matchAll(new RegExp(`['"\`]${name}['"\`]`, 'g')), () => name))
  const events = Array.from(source.matchAll(/(?<!function )\baddCustomerContractEvent\(/g), match => {
    const type = /\beventType(?::\s*([^,\n}]+))?/.exec(source.slice(match.index, match.index! + 400))
    return (type?.[1] ?? 'variabel').trim().replace(/^['"`]|['"`]$/g, '')
  }).filter(type => !HARMLESS.includes(type)).map(type => `addCustomerContractEvent ${type}`)
  return [...named, ...events].sort()
}

it('alla anrop som kan avsluta ett avtal är kända och frågar först', () => {
  const found = Object.fromEntries(['app', 'lib', 'components'].flatMap(files).map(file => [file, endingCalls(readFileSync(file, 'utf8'))] as const).filter(([, calls]) => calls.length))
  expect(found, 'Ett nytt anrop kan avsluta ett avtal. Fråga companyEndingRefusal före anropet och lägg sedan till det här.').toEqual({
    // requireCompanyMayEndCustomer
    'app/admin/customers/[id]/profile-actions.part-1.ts': ['gridex_close_customer_lifecycle_v1'],
    'app/admin/customers/[id]/profile-actions.part-2.ts': ['gridex_archive_customer_v1'],
    // companyEndingRefusal för allt utom kundens ånger
    'app/admin/customers/[id]/actions.part-4.ts': ['gridex_register_customer_lifecycle_decision_v1'],
    // requireCompanyMayEnd och requireContractEndedBy. Den ensamma 'cancelled' gäller avtal som inte är tecknade.
    // Leverantörens uppsägning väntar i databasen.
    'components/admin/customers/contracts/actions.ts': ['addCustomerContractEvent SUPPLIER_TERMINATION_WITHDRAWAL_EVENT', 'addCustomerContractEvent cancelled', 'addCustomerContractEvent terminalEvent', 'addCustomerContractEvent terminated', 'addCustomerContractEvent variabel'],
    // Själva skrivningen. Den används bara genom anropen ovan.
    'lib/customer-contracts/db.ts': ['gridex_record_customer_contract_event_v1'],
    // Samma avslut när bytet står kvar. Anropas bara från de två kundkortsvägarna ovan, efter requireCompanyMayEndCustomer.
    'lib/customer-contracts/confirmedSwitchEnding.ts': ['gridex_end_customer_keep_switch_v1'],
    // Tar bara emot kunden och ett byte som orsak.
    'lib/customer-contracts/waitingNewBusiness.ts': ['gridex_end_customer_on_request_v1'],
  })
})

it('ett nytt anrop utan kontroll hittas', () => {
  expect(endingCalls(`await addCustomerContractEvent({ companyId, eventType: 'cancelled', note })`)).toEqual(['addCustomerContractEvent cancelled'])
  expect(endingCalls(`await addCustomerContractEvent({\n companyId,\n eventType,\n})`)).toEqual(['addCustomerContractEvent variabel'])
  expect(endingCalls(`await rpc("gridex_archive_customer_v1", {})`)).toEqual(['gridex_archive_customer_v1'])
  expect(endingCalls(`await addCustomerContractEvent({ eventType: 'updated' })`)).toEqual([])
})
