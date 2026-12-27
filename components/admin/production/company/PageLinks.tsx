export const PAGE_SIZE = 100
export const pageFrom = (value: unknown) => typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 1

/** Visar hur många rader som finns och länkar till nästa sida. Inget göms utan besked. */
export default function PageLinks({ page, total, name, anchor }: { page: number; total: number; name: string; anchor: string }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages === 1 && page === 1) return null
  const link = (to: number, text: string) => <a className="font-semibold underline" href={`?${name}=${to}#${anchor}`}>{text}</a>
  return <p className="flex flex-wrap gap-4"><span>{total} totalt. Sida {page} av {pages}.</span>{page > 1 ? link(Math.min(page - 1, pages), 'Föregående sida') : null}{page < pages ? link(page + 1, 'Nästa sida') : null}</p>
}
