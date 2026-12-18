// Review 2026-12-16 round 2, section 5 (V1, step 4 of the serial plan): the
// email "contract.power_of_attorney_required" needs a fullmakt signing link that
// does not exist yet (owner decision B1). Rendering it without one always
// fails, so the application sat in retries. Until a link exists the email is
// withheld and the operator collects the fullmakt manually; with a link the
// email renders. The public status and reason are unchanged (covered by
// website-application-lifecycle-reference.test.ts).
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { DEFAULT_EMAIL_TEMPLATES, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'
import { websitePoaCompletionPlan } from '@/lib/website/poaCompletionRequest'

const template = DEFAULT_EMAIL_TEMPLATES.find((row) => row.template_key === 'contract.power_of_attorney_required') as unknown as CompanyEmailTemplate
const baseVariables = {
  customer_name: 'Kund', company_name: 'Bolag A', contract_name: 'Elavtal', support_email: 'support@example.test',
}

describe('a website application that still needs a fullmakt', () => {
  it.each([
    ['no fullmakt', null, 'power_of_attorney_missing'],
    ['a fullmakt that cannot be sent externally', 'poa-1', 'power_of_attorney_not_externally_sendable'],
  ])('with %s and no signing link withholds the email and asks for manual collection', (_label, powerOfAttorneyId, reasonCode) => {
    for (const powerOfAttorneyUrl of [undefined, null, '', '   ', 'http://insecure.example.test/x', 'not a url']) {
      expect(websitePoaCompletionPlan({ powerOfAttorneyId, powerOfAttorneyUrl })).toEqual({
        reasonCode,
        sendRequestEmail: false,
        powerOfAttorneyUrl: null,
        nextAction: 'request_power_of_attorney_completion',
        operatorAction: 'collect_power_of_attorney_manually',
        requestEmailWithheldReason: 'power_of_attorney_request_link_unavailable',
      })
    }
  })

  it('with a signing link asks the customer by email, and that email renders', () => {
    const plan = websitePoaCompletionPlan({ powerOfAttorneyId: null, powerOfAttorneyUrl: ' https://portal.example.test/fullmakt/abc ' })

    expect(plan).toEqual({
      reasonCode: 'power_of_attorney_missing',
      sendRequestEmail: true,
      powerOfAttorneyUrl: 'https://portal.example.test/fullmakt/abc',
      nextAction: 'request_power_of_attorney_completion',
    })
    const rendered = renderEmailTemplate(template, { ...baseVariables, power_of_attorney_url: plan.powerOfAttorneyUrl }, { eventKey: 'contract.power_of_attorney_required' })
    expect(rendered.text).toContain('https://portal.example.test/fullmakt/abc')
  })

  it('the email cannot render without the link, which is why it is withheld', () => {
    expect(() => renderEmailTemplate(template, { ...baseVariables, power_of_attorney_url: '' }, { eventKey: 'contract.power_of_attorney_required' }))
      .toThrow(/email_template_required_variable_missing:contract\.power_of_attorney_required:power_of_attorney_url/)
  })
})
