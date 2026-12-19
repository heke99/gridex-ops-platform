// Queue item from track 5 (README §13): the fullmakt register has an explicit
// "Skapa/återställ arkiv" and "Koppla om" action that posts a reason, and shows
// the archive and evidence status (X-Poa-Archive-Status, X-Poa-Evidence-Status).
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PoaArchiveActions, { poaArchiveStatusText } from '@/app/admin/powers-of-attorney/PoaArchiveActions'

describe('archive actions in the fullmakt register', () => {
  it('offers both explicit decisions with a required reason', () => {
    const html = renderToStaticMarkup(React.createElement(PoaArchiveActions, { documentUrl: '/api/admin/powers-of-attorney/x/document' }))
    expect(html).toContain('Skapa/återställ arkiv')
    expect(html).toContain('Koppla om')
    expect(html).toMatch(/<textarea[^>]*minLength="10"[^>]*maxLength="1000"[^>]*required/)
    // Disabled until a valid reason is written.
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
  })

  it('explains the status headers in Swedish', () => {
    expect(poaArchiveStatusText({ archive: 'verified', evidence: 'current', httpStatus: 200 }))
      .toBe('Arkiverat original verifierat. Underlaget stämmer med arkivet.')
    expect(poaArchiveStatusText({ archive: 'verified', evidence: 'changed_since_archive', httpStatus: 200 }))
      .toBe('Arkiverat original verifierat. Godkännandeunderlaget har ändrats efter arkiveringen.')
    expect(poaArchiveStatusText({ archive: 'not_archived', evidence: null, httpStatus: 404 })).toBe('Inget arkiverat original ännu.')
    expect(poaArchiveStatusText({ archive: null, evidence: null, httpStatus: 422 })).toBe('Det arkiverade originalet kunde inte verifieras')
    expect(poaArchiveStatusText({ archive: null, evidence: null, httpStatus: 404 })).toBe('Status kunde inte hämtas')
  })
})
