import { portalDisplayBranding } from "@/lib/customer-portal/displayBranding";
import type { ReactNode } from "react";
import Link from "next/link";
import { portalLogoutAction } from "@/lib/auth/logoutAction";
import { getCustomerPortalContext, listPortalCompanyChoices } from "@/lib/customer-portal/db";
import { portalHasProduction } from "@/lib/customer-portal/production";
import { choosePortalCompanyAction } from "./actions";
import { PortalSupportContact } from "./supportContact";

export const dynamic = "force-dynamic";

export default async function PortalLayout({
  children,
}: {
  children: ReactNode;
}) {
  const context = await getCustomerPortalContext();
  const [showProduction, companies] = await Promise.all([
    portalHasProduction(context),
    listPortalCompanyChoices(context),
  ]);
  const { portalName, supportHref } = portalDisplayBranding(context);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-5 sm:px-8 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              {portalName}
            </p>
            <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">
              Mina sidor
            </h1>
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <nav className="flex flex-wrap gap-2">
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal"
              >
                Översikt
              </Link>
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/fakturor"
              >
                Fakturor
              </Link>
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/avtal"
              >
                Avtal
              </Link>
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/status"
              >
                Status
              </Link>
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/arenden"
              >
                Ärenden
              </Link>
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/komplettera"
              >
                Komplettera
              </Link>
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/forbrukning"
              >
                Förbrukning
              </Link>
              {showProduction ? (
                <Link
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                  href="/portal/produktion"
                >
                  Produktion
                </Link>
              ) : null}
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                href="/portal/anlaggningar"
              >
                Anläggningar
              </Link>
              {context.customerIds.length === 0 ? (
                <Link
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                  href="/portal/koppla-kund"
                >
                  Koppla kund
                </Link>
              ) : null}
            </nav>

            {companies.length > 1 ? (
              <form action={choosePortalCompanyAction} className="flex items-end gap-2">
                <label className="grid gap-1 text-xs font-medium text-slate-600">
                  Elhandlare
                  <select key={context.companyId} name="company_id" defaultValue={context.companyId ?? ""} className="rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-900">
                    {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
                  </select>
                </label>
                <button className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                  Byt
                </button>
              </form>
            ) : null}

            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              {context.userEmail ?? "Inloggad kund"}
            </div>

            <form action={portalLogoutAction}>
              <button className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                Logga ut
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8 sm:px-8">
        <PortalSupportContact href={supportHref}>{children}</PortalSupportContact>
      </main>
    </div>
  );
}
