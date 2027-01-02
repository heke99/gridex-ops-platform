import { expect, it } from 'vitest'
import config from '../next.config'
import traces from '../scripts/ediel-rule-traced-routes.json'
it.each(['/api/internal/manual-inbound/cron','/api/webhooks/manual-inbound','/api/internal/customer-operations/cron','/admin/customers/[id]'])('paketerar dokumentläsaren för %s och behåller Ediel-reglerna', route => {
  const key = route.replaceAll('[','\\[').replaceAll(']','\\]')
  const files = config.outputFileTracingIncludes?.[key]
  expect(files).toContain('./lib/inbound-mail/manualMailDocumentParserWorker.cjs')
  expect(files).toContain('./node_modules/pdf-lib/**/*')
  expect(files).toContain('./node_modules/xlsx/**/*')
  if (traces.routes.includes(route)) expect(files).toContain('./lib/ediel/rules/generated/index.json')
})
