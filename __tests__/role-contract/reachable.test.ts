// H94/H181: ingen sida får bli osynlig. Varje fast sida i sidregistret finns i menyn, länkas från en
// annan sida, eller står här med skäl. En sida som får en länk måste tas bort härifrån, så listan krymper.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ADMIN_PATH_ACCESS } from '@/lib/admin/adminPathAccess'

/** Sidor som bara nås med direkt adress, och vem som ska ge dem en länk. */
const DIRECT_ADDRESS_ONLY: Record<string, string> = {
  '/admin/billing/ai-parser': 'faktureringsspåret: länk från fakturasidan (H105)',
  '/admin/billing/import': 'faktureringsspåret: länk från fakturasidan (H105)',
  '/admin/billing/quality': 'faktureringsspåret: länk från fakturasidan (H105)',
  '/admin/billing/underlays': 'faktureringsspåret: länk från fakturasidan (H105)',
  '/admin/company-actor-status': 'samma uppgifter som driftstatus (H184)',
  '/admin/customers/tenant-test': 'internt test för Gridex',
  '/admin/ediel/anvisningar': 'elmarknaden, bara Gridex',
  '/admin/ediel/brp-bortfall': 'elmarknaden: länk när driften får rätten (B14/H73)',
  '/admin/ediel/customer-record-retention': 'elmarknaden: nås via /retention/customer-records',
  '/admin/ediel/mail-readiness': 'elmarknaden, bara Gridex',
  '/admin/ediel/requested-customer-changes': 'elmarknaden',
  '/admin/ediel/test-center/metering-to-invoice': 'elmarknaden, bara Gridex',
  '/admin/platform/ediel/versions': 'elmarknaden, bara Gridex',
}

const files = execFileSync('git', ['ls-files', 'app/**/*.tsx', 'components/**/*.tsx', 'lib/admin/navigation*.ts'], { encoding: 'utf8' })
  .split('\n').filter(Boolean)
const sources = files.map((file) => [file, readFileSync(file, 'utf8')] as const)

function linked(path: string): boolean {
  const own = `app${path}/`
  const target = new RegExp(`['"\`]${path.replaceAll('/', '\\/')}['"\`?#$]`)
  // En undersida som länkas från sin översida med en konstant för översidans adress.
  const parent = `app${path.slice(0, path.lastIndexOf('/'))}/page.tsx`
  const viaConstant = new RegExp(`href=\\{\`\\$\\{\\w+\\}${path.slice(path.lastIndexOf('/'))}[\`?#]`)
  if (sources.some(([file, text]) => file === parent && viaConstant.test(text))) return true
  return sources.some(([file, text]) => !file.startsWith(own) && text.split('\n').some((line) => target.test(line) && !/revalidatePath|redirect\(/.test(line)))
}

it('varje fast sida nås från menyn eller en annan sida', () => {
  const unreachable = Object.entries(ADMIN_PATH_ACCESS)
    .filter(([path, access]) => !path.includes('[') && access.kind !== 'redirect')
    .map(([path]) => path)
    .filter((path) => !linked(path))
    .sort()
  expect(unreachable).toEqual(Object.keys(DIRECT_ADDRESS_ONLY).sort())
})
