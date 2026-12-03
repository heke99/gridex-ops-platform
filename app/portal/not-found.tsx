import Link from "next/link";

export default function PortalNotFound() {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 text-slate-900">
      <h1 className="text-xl font-semibold">Sidan eller fakturan hittades inte</h1>
      <p className="mt-2 text-sm text-slate-600">
        Den du söker finns inte eller är inte kopplad till ditt kundkonto.
      </p>
      <Link
        href="/portal/fakturor"
        className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4"
      >
        Till Mina fakturor
      </Link>
    </section>
  );
}
