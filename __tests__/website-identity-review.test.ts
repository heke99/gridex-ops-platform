import { expect, it, vi } from 'vitest'
import {
  WebsiteApplicationError,
  controlledBusinessBlockingReason,
  controlledBusinessNextStep,
  controlledBusinessStatus,
  isControlledBusinessError,
  operationalErrorMessage,
} from '@/lib/website/customerApplicationShared'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

it('routes a website match to staff without telling the applicant how many records exist', () => {
  const match = new WebsiteApplicationError({
    code: 'ambiguous_customer_match',
    message: 'Flera möjliga kunder hittades.',
  })
  expect(isControlledBusinessError(match)).toBe(true)
  expect(controlledBusinessStatus(match)).toBe('manual_review')
  expect(operationalErrorMessage(match)).toBe('Vi behöver kontrollera uppgifterna innan ansökan kan gå vidare.')
  expect(controlledBusinessBlockingReason(match)).toMatchObject({
    severity: 'blocking',
    label: 'Kontrollera kundens identitet',
  })
  expect(controlledBusinessNextStep(match)).toContain('identitet')
})

it('keeps technical errors separate from staff review', () => {
  expect(isControlledBusinessError(new WebsiteApplicationError({ code: 'internal_error', message: 'Test' }))).toBe(
    false,
  )
})
