import { describe, expect, it, vi } from 'vitest'
import { getManualMailReviewDetail } from '@/lib/inbound-mail/manualMailReviewQueue'

const letter = '83000000-0000-4000-8000-000000000001'
const company = '83000000-0000-4000-8000-000000000002'
const other = '83000000-0000-4000-8000-000000000003'
const client = (data: unknown, error: unknown = null) => ({
  from: vi.fn(() => { throw new Error('raw_mail_selection_forbidden') }),
  rpc: vi.fn(async () => ({ data, error })),
})

describe('controlled manual mail', () => {
  it('passes the company explicitly, retains descriptors and never returns inline bytes', async () => {
    const db = client({ id: letter, company_id: company,
      attachments: [{ mimePart: 1, filename: 'synthetic.txt', contentBase64: 'Zg==', downloadable: true }] })
    const row = await getManualMailReviewDetail(db as never, letter, company)
    expect(row?.attachmentDescriptors).toMatchObject([{ mimePart: 1, downloadable: true }])
    expect(JSON.stringify(row)).not.toContain('contentBase64')
    expect(db.rpc).toHaveBeenCalledWith('gridex_read_manual_mail_v1', {
      p_message_id: letter, p_company_id: company, p_part: null,
    })
    expect(db.from).not.toHaveBeenCalled()
  })

  it('accepts a canonical database UUID for the same uppercase input', async () => {
    const id = 'a' + letter.slice(1), owner = 'b' + company.slice(1)
    const db = client({ id, company_id: owner, attachments: [] })
    expect(await getManualMailReviewDetail(db as never, id.toUpperCase(), owner.toUpperCase())).toMatchObject({ id, company_id: owner })
  })

  it('does not imply a company from an empty or malformed selection', async () => {
    const db = client(null)
    for (const invalid of ['', 'not-a-company']) expect(await getManualMailReviewDetail(db as never, letter, invalid)).toBeNull()
    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalled()
  })

  it.each([{ id: other, company_id: company }, { id: letter, company_id: other }])('rejects a mismatched reply %#', async data => {
    const db = client(data)
    await expect(getManualMailReviewDetail(db as never, letter, company)).rejects.toThrow('Mejlet kunde inte verifieras.')
    expect(db.from).not.toHaveBeenCalled()
  })

  it('makes no second attempt when the letter is hidden or the database refuses to log access', async () => {
    const db = client(null)
    expect(await getManualMailReviewDetail(db as never, letter)).toBeNull()
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.from).not.toHaveBeenCalled()
    const failure = client(null, { message: 'audit_unavailable' })
    await expect(getManualMailReviewDetail(failure as never, letter)).rejects.toThrow('Mejlet kunde inte hämtas.')
    expect(failure.rpc).toHaveBeenCalledTimes(1)
    expect(failure.from).not.toHaveBeenCalled()
  })
})
