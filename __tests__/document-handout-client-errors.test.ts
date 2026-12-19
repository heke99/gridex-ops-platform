// "Lämna ut kopia" used a plain GET form: a refusal (no valid power of attorney,
// missing right, missing purpose) replaced the page with raw JSON. The request now
// runs from the card: a refusal is shown as text next to the button, and only a
// streamed file is saved. Two documents in two companies keep separate URLs.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { documentHandoutUrl, requestDocumentHandout, HANDOUT_FAILED_MESSAGE } from '@/components/admin/customers/document-card/documentHandout'
import DocumentHandoutForm from '@/components/admin/customers/document-card/DocumentHandoutForm'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('document handout from the customer card', () => {
  it('builds the handout URL for exactly this document with purpose and channel', () => {
    expect(documentHandoutUrl('doc-a', 'customer_request', 'email'))
      .toBe('/api/admin/customer-documents/doc-a?mode=handout&purpose=customer_request&channel=email')
    expect(documentHandoutUrl('doc/b', 'x', 'y')).toContain('/api/admin/customer-documents/doc%2Fb?')
  })

  it('shows the refusal text from the server instead of raw JSON', async () => {
    const refusal = 'Fullmakten är återkallad. En kopia lämnas inte ut till tredje part.'
    const fetcher = vi.fn(async () => json(409, { error: refusal, code: 'customer_document_handout_poa_not_valid' }))
    await expect(requestDocumentHandout(fetcher, 'doc-a', 'grid_owner', 'email')).resolves.toEqual({ ok: false, message: refusal })
    expect(fetcher).toHaveBeenCalledWith('/api/admin/customer-documents/doc-a?mode=handout&purpose=grid_owner&channel=email', expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('falls back to a plain message when the answer is not readable or the network fails', async () => {
    await expect(requestDocumentHandout(async () => new Response('<html>', { status: 500 }), 'doc-a', 'p', 'c'))
      .resolves.toEqual({ ok: false, message: HANDOUT_FAILED_MESSAGE })
    await expect(requestDocumentHandout(async () => { throw new TypeError('offline') }, 'doc-a', 'p', 'c'))
      .resolves.toEqual({ ok: false, message: HANDOUT_FAILED_MESSAGE })
    await expect(requestDocumentHandout(async () => json(403, { error: { nested: true } }), 'doc-a', 'p', 'c'))
      .resolves.toEqual({ ok: false, message: HANDOUT_FAILED_MESSAGE })
  })

  it('returns the file with its name when the copy is streamed', async () => {
    const fetcher = async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Fullmakt A.pdf"; filename*=UTF-8''Fullmakt%20%C3%85.pdf`,
    } })
    const result = await requestDocumentHandout(fetcher, 'doc-a', 'customer_request', 'email')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.fileName).toBe('Fullmakt Å.pdf')
      expect(result.blob.size).toBe(4)
    }
  })

  it('renders no GET form that would navigate to the JSON answer', () => {
    const html = renderToStaticMarkup(React.createElement(DocumentHandoutForm, { documentId: 'doc-a' }))
    expect(html).not.toMatch(/method="get"/i)
    expect(html).not.toContain('action="/api/admin/customer-documents')
    expect(html).toContain('Lämna ut kopia')
    expect(html).toContain('name="purpose"')
    expect(html).toContain('name="channel"')
    expect(html).toContain('role="status"')
  })
})
