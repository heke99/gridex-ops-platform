import { createHash } from 'node:crypto'

/** The saved copies of 20261224891200 for tests without a database: the first document of an id is kept. The SQL has its own test. */
export function savedInvoiceCopyFake() {
  const saved = new Map<string, string>()
  return {
    saved,
    /** The answer to a copy call, or undefined when `name` is another function. */
    answer(name: string, args: Record<string, unknown>): unknown {
      if (name === 'gridex_list_missing_invoice_copies_v1') return []
      if (name !== 'gridex_read_invoice_copy_v1' && name !== 'gridex_save_invoice_copy_v1') return undefined
      const key = [args.p_company_id, args.p_document_kind, args.p_document_id].join(':')
      if (name === 'gridex_save_invoice_copy_v1' && !saved.has(key)) saved.set(key, String(args.p_body_base64))
      const bodyBase64 = saved.get(key)
      return bodyBase64 === undefined ? null : { bodyBase64, sha256: createHash('sha256').update(Buffer.from(bodyBase64, 'base64')).digest('hex') }
    },
  }
}
