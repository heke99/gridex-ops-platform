import Link from 'next/link'

/** Shown instead of a page about one protected customer. It does not say why the page is restricted. */
export default function RestrictedCustomerNotice({ title, backHref, backLabel }: { title: string; backHref: string; backLabel: string }) {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-12">
      <h1 className="text-xl font-semibold text-slate-950">{title}</h1>
      <p className="text-sm text-slate-700">Kunden hanteras av en behörig handläggare. Kontakta bolagsansvarig om du behöver hjälp med ärendet.</p>
      <Link href={backHref} className="text-sm font-semibold text-sky-700 underline-offset-2 hover:underline">{backLabel}</Link>
    </main>
  )
}
