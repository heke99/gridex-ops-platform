// QB7 (owner decision 2026-12-19, 2): the sender page states the domain status in plain Swedish,
// with the reason when the verification failed, and which sender is used right now.
import { describe, expect, it } from 'vitest'
import { describeCompanySenderStatus, describeSenderInUse } from '@/lib/email/companySenderStatus'

describe('domänstatus i klartext', () => {
  it('utan inställningar eller domän: Ej påbörjad', () => {
    expect(describeCompanySenderStatus(null, [])).toMatchObject({ key: 'not_started', label: 'Ej påbörjad', reasons: [] })
    expect(describeCompanySenderStatus({ verification_status: 'pending_dns', domain: null }, [])).toMatchObject({ key: 'not_started' })
  })

  it('väntar på DNS och verifierad', () => {
    expect(describeCompanySenderStatus({ verification_status: 'pending_dns', domain: 'bolaget-a.se' }, [])).toMatchObject({ key: 'pending_dns', label: 'Väntar på DNS' })
    expect(describeCompanySenderStatus({ verification_status: 'verified', domain: 'bolaget-a.se' }, [])).toMatchObject({ key: 'verified', label: 'Verifierad', reasons: [] })
  })

  it('misslyckad visar orsaken från leverantören och de DNS-poster som inte stämmer', () => {
    const status = describeCompanySenderStatus(
      { verification_status: 'failed', domain: 'bolaget-a.se', readiness_notes: ['DKIM är inte verifierad hos Resend ännu.', 42, ''] },
      [
        { record_type: 'TXT', name: 'resend._domainkey.bolaget-a.se', status: 'failed' },
        { record_type: 'MX', name: 'send.bolaget-a.se', status: 'verified' },
      ],
    )
    expect(status).toMatchObject({ key: 'failed', label: 'Misslyckad' })
    expect(status.reasons).toEqual([
      'DKIM är inte verifierad hos Resend ännu.',
      'TXT-posten resend._domainkey.bolaget-a.se hittades inte eller har fel värde.',
    ])
  })

  it('misslyckad utan uppgiven orsak säger det rakt ut', () => {
    expect(describeCompanySenderStatus({ verification_status: 'failed', domain: 'bolaget-a.se' }, []).reasons)
      .toEqual(['Leverantören angav ingen orsak. Kontrollera att DNS-posterna är inlagda exakt som de visas och försök igen.'])
  })
})

describe('avsändaren som används nu', () => {
  it('bolagets egen avsändare när domänen är verifierad', () => {
    expect(describeSenderInUse({ from: 'Kundtjänst A <kundtjanst@bolaget-a.se>', mode: 'verified_domain', replyTo: 'svar@bolaget-a.se' }))
      .toEqual({ from: 'Kundtjänst A <kundtjanst@bolaget-a.se>', kind: 'Bolagets egen avsändare', replyTo: 'svar@bolaget-a.se' })
  })

  it('annars ingen avsändare för kundmejl: kundmejlen väntar, plattformens avsändare visas inte som kundavsändare', () => {
    // Owner decision 2026-12-20 ("Alla kundmejl"): customer mail never goes from the platform sender.
    expect(describeSenderInUse({ from: 'Elbolaget A via Plattformen <noreply@plattform.example>', mode: 'fallback', replyTo: 'svar@bolaget-a.se' }))
      .toEqual({ from: null, kind: 'Ingen avsändare för kundmejl ännu. Kundmejlen väntar och skickas när domänen är verifierad.', replyTo: 'svar@bolaget-a.se' })
  })
})
