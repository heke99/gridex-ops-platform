import { expect, it } from 'vitest'
import { processActorRole } from '@/lib/ediel/core/marketRole'
const supplier = 'supplier'
const esco = 'energy_service_company'

it('binds only listed DDQ/DGI field 311 values and keeps legacy family references', () => {
  for (const value of [
    '23-DDQ-E66-S',
    '23-DDQ-E66-T',
    '23-DDQ-E31-S',
    '23-DDQ-E31-T',
    '23-DDQ-S02-S',
    '23-DDQ-S03-S',
    '23-DDQ-S05-S',
    '23-DDQ-S07-S',
    '23-DDQ-S07-T',
    '23-DDQ-PRODAT',
    '23-DDQ-UTILTS',
  ])
    expect(processActorRole(value), value).toBe(supplier)
  for (const value of ['23-DGI-E66-T', ' 23-dgi-e66-s ', '23-DGI-PRODAT', '23-DGI-UTILTS'])
    expect(processActorRole(value), value).toBe(esco)
  for (const value of [
    '23-DGI-S02-S',
    '23-DDQ-S02-T',
    '23-DDQ-E66',
    '23-DDQ-UNKNOWN',
    '23-DDQ-E73-T',
    '23-DDQ-E66-T-extra',
    '23-DEC-E66-S',
    '23-DGI-E66-X',
    '23-DDQ-S05-OTHER',
    null,
  ])
    expect(processActorRole(value), String(value)).toBeNull()
})
