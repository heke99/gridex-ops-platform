// r4456: NY.41
// Första Z03:t för ett vanligt ärende, där ingen har sparat ett val av fakturamottagare.
import { expect, it, vi } from 'vitest'
import { seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal } from './helpers/ediel-normal-switch-native-fixture'
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
vi.mock('server-only', () => ({}))

it.each([['med sparat val', true], ['utan sparat val', false]] as const)('första Z03:t går att skapa %s', async (_, chosen) => {
  const f = await seedNormalSwitchNativeFixture({ deferOriginal: true, requestedStartDate: futureNativeSupplyDate(20) })
  if (!chosen) sql(`UPDATE public.supplier_switch_requests SET validation_snapshot='{}'::jsonb WHERE id=${literal(f.switchId)} AND company_id=${literal(f.companyId)}`)
  const message = await prepareAndQueueEdielZ03({ actorUserId: f.actorUserId, switchRequestId: f.switchId, communicationRouteId: f.routeId, environment: 'test' })
  expect(message.status).toBe('queued')
})
