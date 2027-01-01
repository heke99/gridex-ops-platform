import Link from 'next/link'

const PAGE_SIZE = 50

/** Keep the whole company month for payment decisions and totals. Paginate only the table. */
export function invoiceReviewPage<T>(items: readonly T[], raw: unknown) {
  const requested = typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : 1
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const page = Number.isSafeInteger(requested) ? Math.min(requested, pages) : 1
  const offset = (page - 1) * PAGE_SIZE
  return { rows: items.slice(offset, offset + PAGE_SIZE), page, pages, total: items.length }
}

type NavigationProps = {
  page: number
  pages: number
  total: number
  month: string
  customer: string | null
}

export function InvoiceReviewNavigation({ page, pages, total, month, customer }: NavigationProps) {
  if (pages <= 1) return null
  const href = (target: number) => {
    const params = new URLSearchParams({ month, invoice_page: String(target) })
    if (customer) params.set('customer', customer)
    return '/admin/billing?' + params.toString() + '#fakturaunderlag'
  }
  const link = 'inline-flex min-h-11 items-center rounded-lg border px-3 font-semibold hover:bg-slate-50'
  return (
    <nav aria-label="Sidor med fakturaunderlag" className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
      <span className="mr-auto">
        Sida {page} av {pages} · {total} underlag
      </span>
      {page > 1 && (
        <Link className={link} href={href(page - 1)} prefetch={false}>
          Föregående
        </Link>
      )}
      {page < pages && (
        <Link className={link} href={href(page + 1)} prefetch={false}>
          Nästa
        </Link>
      )}
    </nav>
  )
}
