// r4456: 15.3, F520, NY.29
import { expect, it, vi } from 'vitest'
import { ingestUtiltsE66MeteringValues } from '@/lib/ediel/metering/meteringValueEngine'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
it.each(['Gridex', 'Bolag B', 'Bolag C'])('skiljer saknat värde från faktiskt noll för %s', async companyId => {
  for (const [kind, minutes] of [['month', 0], ['hour', 60], ['quarter', 15]] as const) {
    const source = minutes === 0 ? observationHandoffMessage() : energyHandoffMessage()
    let raw = source.raw_payload!.replace("STS+7++21::260'", '')
    if (kind === 'hour') raw = raw.replace('354:15:806', '354:60:806').replace('202607010015:719','202607010100:719')
    const preview = (value:string) => ingestUtiltsE66MeteringValues({
      companyId, meteringPointId:'point', utiltsMessageId:'inbound', persist:false,
      rawPayload:recountEdifactUnt(raw.replace("QTY+136:500'",value)),
    })
    const zero = await preview("QTY+136:0'")
    expect(zero.gaps).toEqual([])
    expect(zero.normalized.values).toMatchObject([{quantity:0, quality:'measured'}])
    const missing = await preview("QTY+136:NULL'STS+8+46'")
    expect(missing.normalized.values).toMatchObject([{quantity:null, quality:'missing'}])
    expect(missing.gaps,kind).toMatchObject([{expectedCount:1,actualCount:0}])
  }
})
