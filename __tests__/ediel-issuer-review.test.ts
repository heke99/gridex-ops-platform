import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import IssuerReview, { issuerApproval, type IssuerReviewData } from '@/app/admin/ediel/certificate-trust/platform/IssuerReview'

const fingerprint = 'ef21'.repeat(16)
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })
const source = 'Expisoft separat kontrollblad, utgåva 4'
const root = {
  subject: 'Provrot', issuer: 'Provrot', sha256: fingerprint,
  validFrom: '2021-08-15T00:00:00Z', validTo: '2031-06-05T00:00:00Z',
  source: 'https://ca.example.invalid/root',
}
const issuer: IssuerReviewData = {
  reviewId: 'provunderlag-v3', name: 'Provutfärdare', root,
  intermediates: [{ ...root, subject: 'Provmellanled', sha256: '73'.repeat(32) }],
  crlSources: ['https://ca.example.invalid/list'],
  blockedReason: null, decision: null,
}
const decision = {
  id: 'provbeslut', approvedAt: '2025-11-20T14:10:00Z', approvedBy: 'Provgranskare',
  fingerprint, source, revocation: null,
}
const comparison = { fingerprint, source, confirmed: true }

describe('Jämförelse av rotcertifikat', () => {
  it('binder ett fullständigt fingeravtryck och källan till exakt granskat underlag', () => {
    const bytes = fingerprint.toUpperCase().match(/../g)!.join(':')
    expect(issuerApproval(issuer, { ...comparison, fingerprint: bytes, source: ' ' + source + ' ' }))
      .toEqual({ reviewId: issuer.reviewId, fingerprint, source, confirmed: true })
    expect(issuerApproval(issuer, comparison)).toEqual({ reviewId: issuer.reviewId, fingerprint, source, confirmed: true })
  })

  it.each(['', fingerprint.slice(1), fingerprint + 'a', 'd' + fingerprint.slice(1),
    'xx' + fingerprint, fingerprint.replace('e', 'Ｅ'), issuer.intermediates[0].sha256])(
    'nekar ofullständigt, avvikande eller fel certifikats fingeravtryck (%s)', value => {
      expect(issuerApproval(issuer, { ...comparison, fingerprint: value })).toBeNull()
    },
  )

  it('kräver en egen källa och uttrycklig bekräftelse', () => {
    for (const value of ['', '  ', root.source, 'z'.repeat(501)]) {
      expect(issuerApproval(issuer, { ...comparison, source: value })).toBeNull()
    }
    expect(issuerApproval(issuer, { ...comparison, confirmed: false })).toBeNull()
  })

  it('godtar oberoende dokumenterade hänvisningar men ingen katalog, spärrlista eller känslig uppgift', () => {
    const data = {
      ...issuer, root: { ...root, source:'ldap://directory.example.invalid/cn=Expisoft Prov' },
      crlSources:['https://crl.example.invalid/Expisoft Prov'],
    }
    for (const bad of [fingerprint, 'Expisoft', 'Steria AB', 'Expisofts AB', 'Sterias    ', 'Expisoftsen support 7', 'Utfärdarens kontrollblad', 'Expisoft ' + fingerprint,
      'Expisoft LDAP://directory.example.invalid/cn=Expisoft%20Prov',
      'https://crl.example.invalid/Expisoft%20Prov', 'Expisoft https://crl.example.invalid/Expisoft%20Prov',
      'Expisoft lösenord för leverans', 'Steria privat nyckel', 'Expisoft prov.p12']) {
      expect(issuerApproval(data, { ...comparison, source: bad })).toBeNull()
    }
    for (const good of ['Expisoft originalleverans 2026-06-15', 'Steria support, ärende 700',
      'Expisofts support, ärende 701', 'Sterias kontrollblad 2026']) {
      expect(issuerApproval(data, { ...comparison, source: good })).toMatchObject({ source: good, confirmed: true })
    }
  })

  it('stoppar tom, omvänd, framtida eller utgången giltighet i hela kedjan men behåller återkallelse', () => {
    for (const dates of [{ validFrom: '' }, { validTo: '' }, { validFrom: 'okänt' },
      { validFrom: '2032-04-04T00:00:00Z' }, { validFrom: '2027-01-01T00:00:00Z' },
      { validTo: '2026-06-15T12:00:00Z' }, { validTo: '2025-01-01T00:00:00Z' }]) {
      for (const data of [{ ...issuer, root: { ...root, ...dates } },
        { ...issuer, intermediates: [{ ...issuer.intermediates[0], ...dates }] }]) {
        expect(issuerApproval(data, comparison)).toBeNull()
        const html = renderToStaticMarkup(createElement(IssuerReview, {
          issuer: { ...data, decision }, approveAction: vi.fn(), revokeAction: vi.fn(),
        }))
        expect(html).toContain('Återkalla')
        expect(html).not.toContain('Invalid Date')
      }
    }
  })

  it('kan inte godkänna ett spärrat, inaktuellt eller redan godkänt underlag', () => {
    for (const patch of [{ decision }, { blockedReason: 'Saknar bevis' }, { crlSources: [] },
      { reviewId: '' }, { root: { ...root, sha256: '00'.repeat(32) } }]) {
      expect(issuerApproval({ ...issuer, ...patch }, comparison)).toBeNull()
    }
  })
})

describe('Utfärdarens granskningskort', () => {
  it('visar offentliga uppgifter med en tom, spärrad jämförelse och inga automatiska anrop', () => {
    const approveAction = vi.fn()
    const html = renderToStaticMarkup(createElement(IssuerReview, { issuer, approveAction }))
    for (const value of [root.subject, root.source, fingerprint, 'Provmellanled', issuer.intermediates[0].sha256,
      '2021-08-15', '2031-06-05', issuer.crlSources[0], 'alla bolag', 'Ediel-id']) {
      expect(html).toContain(value)
    }
    expect(html).toMatch(/<button[^>]* disabled=""/)
    expect(html).toContain('Beslutet öppnar ingen sändväg och skickar inga meddelanden.')
    expect(html).toContain('Varje mottagarcertifikat måste prövas separat, även efter förnyelse.')
    expect(html).toContain('Godkänn utfärdaren')
    expect(html).not.toMatch(/<input[^>]*(?:checked|value="[^"]+"|type="file")|<textarea|<form|Återkalla/)
    expect(approveAction).not.toHaveBeenCalled()
  })

  it('visar inga beslutsknappar utan anslutna åtgärder', () => {
    expect(renderToStaticMarkup(createElement(IssuerReview, { issuer }))).not.toContain('<button')
  })

  it('behåller separat återkallelse när en ny kontroll har stoppat', () => {
    const revokeAction = vi.fn()
    const html = renderToStaticMarkup(createElement(IssuerReview, {
      issuer: { ...issuer, decision, blockedReason: 'Spärrlistan är för gammal' },
      approveAction: vi.fn(), revokeAction,
    }))
    for (const value of [decision.approvedBy, source, '2025-11-20', 'Spärrlistan är för gammal', 'Återkalla']) {
      expect(html).toContain(value)
    }
    expect(html).not.toMatch(/<input|Godkänn utfärdaren|<button[^>]* disabled=""/)
    expect(revokeAction).not.toHaveBeenCalled()
  })

  it('märker ett tidigare beslut som avvikande när rotcertifikatet byts', () => {
    const changed = { ...issuer, root: { ...root, sha256: '11'.repeat(32) }, decision }
    const html = renderToStaticMarkup(createElement(IssuerReview, {
      issuer: changed, approveAction: vi.fn(), revokeAction: vi.fn(),
    }))
    expect(html).toContain('Beslutet gäller en annan rot')
    expect(html).toContain('Återkalla')
    expect(html).not.toContain('Godkänn utfärdaren')
  })

  it('visar återkallelse och ger aldrig samma beslut förnyad tillit', () => {
    const revocation = { revokedAt: '2025-11-21T11:00:00Z', revokedBy: 'Provåterkallare' }
    const revoked = { ...issuer, decision: { ...decision, revocation } }
    const html = renderToStaticMarkup(createElement(IssuerReview, {
      issuer: revoked, approveAction: vi.fn(), revokeAction: vi.fn(),
    }))
    expect(html).toContain(revocation.revokedBy)
    expect(html).toContain('2025-11-21')
    expect(html).not.toContain('<button')
    expect(issuerApproval(revoked, comparison)).toBeNull()
  })
})
