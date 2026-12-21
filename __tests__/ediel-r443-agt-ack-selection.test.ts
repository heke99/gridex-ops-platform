import { expect, it } from 'vitest'
import { inferEdielAgtCaseForInboundMessage as infer } from '@/lib/ediel/testing/agtRegistry'

it.each(['CONTRL', 'APERAK'])('AGT %s uses one exact case hint without suffix collisions', family => {
  const select = (rawPayload: string, applicationReference?: string, explicitTestCaseCode?: string) =>
    infer({ family, code: family, rawPayload, applicationReference, explicitTestCaseCode })?.testCaseCode ?? null
  for (const key of ['UL1', 'UL2', 'UL3', 'UL4', 'UL6', 'L1', 'L7']) {
    expect(select("RFF+ACW:" + key + "'")).toBe(key)
    expect(select('', 'agt-' + key.toLowerCase())).toBe(key)
    expect(select(key, key)).toBe(key)
  }
  expect(select("RFF+ACW:AGTL1Z03261220123456'")).toBe('L1')
  expect(select("RFF+LI:LIAGTL7Z09261220123456'")).toBe('L7')
  expect(select('UL1', 'L1')).toBeNull()
  expect(select("UCI+UL1+L7'")).toBeNull()
  expect(select('UL10 XL1Y UL7')).toBeNull()
  expect(select('UL1', 'L7', ' l1 ')).toBe('L1')
  expect(select('L1', 'L1', 'unknown')).toBeNull()
})
