import { expect, it } from 'vitest'
import { portalDisplayBranding } from '@/lib/customer-portal/displayBranding'
import { quotedIlikeText } from '@/lib/operations/ilikePattern'

const characters = ['\\', '%', '_', '"', 'a', "'", ',', '.', '(', ')', '*', ' ', '$', '&', 'å']

it('skyddar varje specialtecken och varje kombination precis som de två tidigare stegen', () => {
  // Först jokertecknen i LIKE, sedan citattecknen i PostgREST.
  const protect = (text: string, special: string) => [...text].map(character => special.includes(character) ? '\\' + character : character).join('')
  const previous = (text: string) => protect(protect(text, '\\%_'), '"\\')
  let texts = ['']
  for (let length = 1; length <= 4; length++) {
    texts = texts.flatMap(text => characters.map(character => text + character))
    const different = texts.filter(text => quotedIlikeText(text) !== previous(text))
    expect(different).toEqual([])
  }
  expect(texts).toHaveLength(characters.length ** 4)
  expect(['\\', '%', '_', '"'].map(quotedIlikeText)).toEqual(['\\\\\\\\', '\\\\%', '\\\\_', '\\"'])
})

it('skriver varje snabel-a i portalens e-postlänk som ett vanligt tecken', () => {
  const href = (supportEmail: string) => portalDisplayBranding({ companyId: 'a', customerIds: ['1'],
    branding: { companyId: 'a', supportEmail } } as unknown as Parameters<typeof portalDisplayBranding>[0]).supportHref
  expect(href('hjalp@example.test')).toBe('mailto:hjalp@example.test')
  expect(href('"a@b"@example.test')).toBe('mailto:%22a@b%22@example.test')
  // Ett procenttecken i själva adressen förblir skyddat.
  expect(href('a%40b@example.test')).toBe('mailto:a%2540b@example.test')
})
