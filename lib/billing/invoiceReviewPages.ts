type Row = Record<string, unknown>

/** Read every capped page in primary-key order without narrowing the caller's query scope. */
export async function readInvoiceReviewPages(
  fetchPage: (afterId: string | null) => PromiseLike<{ data: unknown; error: unknown }>,
  invalidCursor: string,
): Promise<Row[]> {
  const rows: Row[] = []
  let afterId: string | null = null
  for (;;) {
    const { data, error } = await fetchPage(afterId)
    if (error) throw error
    if (!Array.isArray(data)) throw new Error('invoice_review_invalid_page')
    const page = data as Row[]
    if (!page.length) return rows
    for (const row of page) {
      if (!row || typeof row.id !== 'string' || !row.id || (afterId !== null && row.id <= afterId)) {
        throw new Error(invalidCursor)
      }
      afterId = row.id
      rows.push(row)
    }
  }
}
