import Link from "next/link";
import AdminDisclosurePanel from "@/components/admin/ui/AdminDisclosurePanel";
import AdminHeader from "@/components/admin/AdminHeader";
import CompanyUserInviteForm from "@/components/admin/companies/CompanyUserInviteForm";
import CompanySettingsActionForm from "@/components/admin/companies/CompanySettingsActionForm";
import { requireAdminPageKeyAccess } from "@/lib/admin/guards";
import { resolveAdminSelectedCompanyReadScope } from "@/lib/tenant/adminScope";
import {
  getCompanyById,
  listCompanyUsersForGovernance,
} from "@/lib/tenant/governance";
import {
  disableCompanyUserAction,
  reactivateCompanyUserAction,
  updateCompanyResponsibleUserAction,
  updateCompanySettingsAction,
} from "./actions";
import SourceStatementsSection from "@/components/admin/companies/SourceStatementsSection";
import { getTenantLegalProfile } from "@/lib/contracts/canonical";
import { legalProfileMissingFieldDetail } from "@/lib/tenant/companyLegalProfile";
import { LEGAL_PROFILE_HEADING, LEGAL_PROFILE_REVIEW_LABEL, legalProfileState } from "@/lib/tenant/legalProfileStatus";
import {
  COMPANY_USER_ROLE_OPTIONS,
  getCompanyMembershipRoleLabel,
  getCompanyUserRoleLabel,
  COMPANY_OWNER_ROLE_OPTION,
} from "@/lib/tenant/companyUserRoles";

export const dynamic = "force-dynamic";

function getBrandingValue(
  branding: Record<string, unknown> | null | undefined,
  key: string,
) {
  const value = branding?.[key];
  return typeof value === "string" ? value : "";
}

function roleLabel(value: string) {
  return getCompanyMembershipRoleLabel(value);
}

const USER_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  active: { label: "Aktiv", tone: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  invited: { label: "Inbjuden", tone: "border-sky-200 bg-sky-50 text-sky-800" },
  pending: { label: "Inbjuden", tone: "border-sky-200 bg-sky-50 text-sky-800" },
  disabled: { label: "Avstängd", tone: "border-rose-200 bg-rose-50 text-rose-800" },
  suspended: { label: "Avstängd", tone: "border-rose-200 bg-rose-50 text-rose-800" },
  locked_security: { label: "Avstängd", tone: "border-rose-200 bg-rose-50 text-rose-800" },
  removed: { label: "Borttagen", tone: "border-slate-200 bg-slate-50 text-slate-700" },
  removed_from_company: { label: "Borttagen", tone: "border-slate-200 bg-slate-50 text-slate-700" },
  revoked: { label: "Inbjudan återkallad", tone: "border-slate-200 bg-slate-50 text-slate-700" },
  invitation_revoked: { label: "Inbjudan återkallad", tone: "border-slate-200 bg-slate-50 text-slate-700" },
};

function userStatus(status: string | null | undefined) {
  return (status && USER_STATUS_LABELS[status]) || { label: "Okänd status", tone: "border-slate-200 bg-slate-50 text-slate-700" };
}

export default async function CompanySettingsPage({ searchParams }: { searchParams?: Promise<{ miljo?: string | string[] }> } = {}) {
  const statementEnvironment = (await searchParams)?.miljo === "test" ? "test" : "production";
  const context = await requireAdminPageKeyAccess("company.settings");
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true });
  const canManageCompany = scope.isPlatformAdmin || context.permissions.some((permission) => permission === "tenants.invite" || permission === "users.write");
  const canManageUsers = scope.isPlatformAdmin || context.permissions.includes("users.write");
  const companyId = scope.companyId;
  const company = companyId ? await getCompanyById(companyId) : null;
  const legalProfile = companyId ? await getTenantLegalProfile(companyId) : null;
  const legalState = legalProfileState(legalProfile);
  const users = companyId ? await listCompanyUsersForGovernance(companyId) : [];
  const branding =
    company?.branding && typeof company.branding === "object"
      ? company.branding
      : null;
  const isLiveApproved = Boolean(
    company?.live_ediel_enabled === true &&
    company?.production_status === "live" &&
    company?.live_approved_at,
  );

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Bolagsinställningar"
        subtitle={canManageCompany ? "Uppdatera bolagets kontaktuppgifter, bolagsansvariga och inloggningsuppgifter inom ditt bolag." : "Visa bolagets kontaktuppgifter, bolagsansvariga och inloggningsuppgifter inom ditt bolag."}
        userEmail={context.email}
      />

      <div className="min-w-0 space-y-4 p-4 lg:p-6 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full [&_textarea]:min-w-0 [&_textarea]:w-full [&_label]:min-w-0 [&_label]:grid-cols-1">
        {!company || !companyId ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Kontot saknar aktiv bolagskoppling. Koppla användaren till ett bolag
            innan bolagsinställningar kan ändras.
          </section>
        ) : (
          <>
            <nav aria-label="Bolagsinställningar" className="flex flex-wrap gap-2 text-sm font-semibold text-slate-700">
              <a href="#company-details" className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Bolagsuppgifter</a>
              <a href="#company-team" className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Användare</a>
              <a href="#legal-profile" className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Juridisk status</a>
              <Link href="/admin/company-settings/avsandare-och-f-skatt" className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Avsändare och F-skatt</Link>
              <Link href="/admin/company-settings/betalsatt" className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Betalsätt</Link>
              <a href="#underlag-leverantorsbyten" className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Underlag för leverantörsbyten</a>
            </nav>
            <section id="sender-and-f-tax" aria-labelledby="sender-and-f-tax-heading" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 id="sender-and-f-tax-heading" className="text-lg font-semibold text-slate-950">Avsändare och F-skatt</h2>
              <p className="mt-1 text-sm text-slate-700">
                Bolagets egen avsändare för kundmejl, domänverifiering och uppgiften om F-skatt på fakturor.
                Tills domänen är verifierad skickas inga kundmejl, inte heller juridiska. De väntar och skickas från bolagets avsändare när domänen är verifierad.
              </p>
              <Link href="/admin/company-settings/avsandare-och-f-skatt" className="mt-3 inline-flex rounded-xl bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
                Öppna Avsändare och F-skatt
              </Link>
            </section>
              <div id="legal-profile" className="scroll-mt-48 rounded-2xl border border-slate-200 bg-white p-4 lg:scroll-mt-32">
                <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-600">Juridisk status</p>
                <h2 className="mt-1 text-base font-semibold text-slate-950">
                  {LEGAL_PROFILE_HEADING[legalState]}
                </h2>
                <p className="mt-2 text-sm text-slate-700">Profilen genereras automatiskt från bolagsuppgifterna. Det finns inget separat juridikformulär.</p>
                <details className="mt-3 text-sm text-slate-700"><summary className="cursor-pointer font-medium">Granskningsuppgifter</summary><div className="mt-2 grid gap-2 md:grid-cols-3">
                  <p><strong>Granskning krävs:</strong> {LEGAL_PROFILE_REVIEW_LABEL[legalState]}</p>
                  <p><strong>Senast synkroniserad:</strong> {legalProfile?.last_synced_at ? new Date(legalProfile.last_synced_at).toLocaleString("sv-SE") : "–"}</p>
                  <p><strong>Tvistlösning:</strong> OPS-standard</p>
                </div></details>
                {(legalProfile?.missing_fields ?? []).length > 0 ? <div className="mt-4 space-y-2">{(legalProfile?.missing_fields ?? []).map((code) => { const detail = legalProfileMissingFieldDetail(companyId, code); return <p key={code} className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900"><strong>{detail.label}:</strong> {detail.message}</p>; })}</div> : null}
              </div>
            <section id="company-details" className="scroll-mt-48 rounded-2xl border border-slate-200 bg-white p-4 lg:scroll-mt-32">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-950">
                    Bolagsuppgifter
                  </h2>
                  <p className="mt-1 text-sm text-slate-700">
                    Dessa uppgifter används i adminytan, onboarding och
                    kommunikation.
                  </p>
                  <p className="mt-2 text-sm text-slate-700">Ediel-id: <strong>{company.ediel_id ?? 'Saknas'}</strong> · Driftmiljö: <strong>{isLiveApproved && company.operating_environment === 'production' ? 'Produktion' : 'Test'}</strong></p>
                  {!isLiveApproved ? <p className="mt-1 text-sm text-amber-800">Ert bolag är i testläge tills Gridex har godkänt driftstart.</p> : null}
                </div>
              </div>
              <CompanySettingsActionForm
                id="company-profile"
                action={updateCompanySettingsAction}
                canWrite={canManageCompany}
                className="mt-4 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2"
              >
                <input type="hidden" name="company_id" value={companyId} />
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">Bolagsnamn</span>
                  <input
                    name="name"
                    required
                    defaultValue={company.name}
                    className="rounded-2xl border border-slate-300 px-4 py-3"
                  />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">Juridiskt bolagsnamn</span>
                  <input name="legal_name" required defaultValue={company.legal_name ?? company.name} className="rounded-2xl border border-slate-300 px-4 py-3" />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">
                    Organisationsnummer
                  </span>
                  <input
                    name="org_number"
                    defaultValue={company.org_number ?? ""}
                    className="rounded-2xl border border-slate-300 px-4 py-3"
                  />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">Momsregistreringsnummer</span>
                  <input name="vat_number" defaultValue={company.vat_number ?? ""} className="rounded-2xl border border-slate-300 px-4 py-3" />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">
                    Kundnummerprefix
                  </span>
                  <input
                    name="customer_number_prefix"
                    defaultValue={company.customer_number_prefix ?? ""}
                    className="rounded-2xl border border-slate-300 px-4 py-3 uppercase"
                    placeholder="Ex. DX eller GDX"
                  />
                  <span className="text-xs leading-5 text-slate-500">
                    Används för nya kundnummer, exempelvis DX-100001. Kan bara ändras innan första kunden har fått kundnummer.
                  </span>
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">
                    Kontaktperson
                  </span>
                  <input
                    name="primary_contact_name"
                    defaultValue={company.primary_contact_name ?? ""}
                    className="rounded-2xl border border-slate-300 px-4 py-3"
                  />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">
                    Kontakt e-post
                  </span>
                  <input
                    name="primary_contact_email"
                    type="email"
                    defaultValue={company.primary_contact_email ?? ""}
                    className="rounded-2xl border border-slate-300 px-4 py-3"
                  />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">Telefon</span>
                  <input
                    name="phone"
                    defaultValue={company.phone ?? ""}
                    className="rounded-2xl border border-slate-300 px-4 py-3"
                  />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">Kundservice öppettider</span>
                  <input name="customer_service_hours" defaultValue={company.customer_service_hours ?? ""} className="rounded-2xl border border-slate-300 px-4 py-3" placeholder="Vardagar 08:00–17:00" />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium text-slate-700">Webbplats</span>
                  <input
                    name="website"
                    defaultValue={company.website ?? ""}
                    className="rounded-2xl border border-slate-300 px-4 py-3"
                  />
                </label>

                <AdminDisclosurePanel id="company-billing" title="Fakturering och kundkommunikation" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="mt-1 text-sm leading-6 text-slate-700">
                    Kontaktuppgifter som används för plattformsadministration,
                    kundkommunikation och framtida faktureringsunderlag.
                  </p>
                  <div className="mt-4 grid gap-4 lg:grid-cols-2">
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Faktura-/kontaktmail
                      </span>
                      <input
                        name="billing_contact_email"
                        type="email"
                        defaultValue={company.billing_contact_email ?? ""}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Kontaktmail för kundkommunikation
                      </span>
                      <input
                        name="support_email"
                        type="email"
                        defaultValue={company.support_email ?? ""}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Fakturatelefon</span><input name="billing_contact_phone" defaultValue={company.billing_contact_phone ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Fakturaadress rad 1</span><input name="billing_address_line_1" defaultValue={company.billing_address_line_1 ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Fakturaadress rad 2</span><input name="billing_address_line_2" defaultValue={company.billing_address_line_2 ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Fakturapostnummer</span><input name="billing_postal_code" defaultValue={company.billing_postal_code ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Fakturaort</span><input name="billing_city" defaultValue={company.billing_city ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Fakturalandkod</span><input name="billing_country_code" defaultValue={company.billing_country_code ?? ""} placeholder={company.country_code ?? "SE"} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm lg:col-span-2"><span className="font-medium text-slate-700">Särskild faktureringsinformation</span><textarea name="billing_terms_summary" defaultValue={company.billing_terms_summary ?? ""} rows={3} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                  </div>
                </AdminDisclosurePanel>

                <AdminDisclosurePanel id="company-address" title="Adress" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mt-4 grid gap-4 lg:grid-cols-2">
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Adressrad 1
                      </span>
                      <input
                        name="address_line_1"
                        defaultValue={company.address_line_1 ?? ""}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Adressrad 2
                      </span>
                      <input
                        name="address_line_2"
                        defaultValue={company.address_line_2 ?? ""}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Postnummer
                      </span>
                      <input
                        name="postal_code"
                        defaultValue={company.postal_code ?? ""}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">Ort</span>
                      <input
                        name="city"
                        defaultValue={company.city ?? ""}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Landkod
                      </span>
                      <input
                        name="country_code"
                        defaultValue={company.country_code ?? "SE"}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                      />
                    </label>
                  </div>
                </AdminDisclosurePanel>

                <AdminDisclosurePanel id="company-complaints" title="Klagomål" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="mt-1 text-sm leading-6 text-slate-700">Minst en faktisk kontaktkanal krävs. Tomma funktionsfält använder support- eller primär e-post som fallback.</p>
                  <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Kontaktperson eller funktion</span><input name="complaints_contact_name" defaultValue={company.complaints_contact_name ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">E-post</span><input name="complaints_email" type="email" defaultValue={company.complaints_email ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Telefon</span><input name="complaints_phone" defaultValue={company.complaints_phone ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Adressrad 1</span><input name="complaints_address_line_1" defaultValue={company.complaints_address_line_1 ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Adressrad 2</span><input name="complaints_address_line_2" defaultValue={company.complaints_address_line_2 ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Postnummer</span><input name="complaints_postal_code" defaultValue={company.complaints_postal_code ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Ort</span><input name="complaints_city" defaultValue={company.complaints_city ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Landkod</span><input name="complaints_country_code" defaultValue={company.complaints_country_code ?? ""} placeholder={company.country_code ?? "SE"} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm xl:col-span-3"><span className="font-medium text-slate-700">Beskrivning</span><textarea name="complaints_description" defaultValue={company.complaints_description ?? ""} rows={3} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                  </div>
                </AdminDisclosurePanel>

                <AdminDisclosurePanel id="company-data-protection" title="Dataskydd" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="mt-1 text-sm leading-6 text-slate-700">Ett namn räcker inte ensamt. Profilen kräver e-post, telefon eller komplett postadress.</p>
                  <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Kontaktperson eller funktion</span><input name="data_protection_contact_name" defaultValue={company.data_protection_contact_name ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">E-post</span><input name="data_protection_email" type="email" defaultValue={company.data_protection_email ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Telefon</span><input name="data_protection_phone" defaultValue={company.data_protection_phone ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Adressrad 1</span><input name="data_protection_address_line_1" defaultValue={company.data_protection_address_line_1 ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Adressrad 2</span><input name="data_protection_address_line_2" defaultValue={company.data_protection_address_line_2 ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Postnummer</span><input name="data_protection_postal_code" defaultValue={company.data_protection_postal_code ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Ort</span><input name="data_protection_city" defaultValue={company.data_protection_city ?? ""} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                    <label className="grid gap-2 text-sm"><span className="font-medium text-slate-700">Landkod</span><input name="data_protection_country_code" defaultValue={company.data_protection_country_code ?? ""} placeholder={company.country_code ?? "SE"} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" /></label>
                  </div>
                </AdminDisclosurePanel>

                <AdminDisclosurePanel id="company-branding" title="Varumärke och kundkommunikation" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="mt-1 text-sm leading-6 text-slate-700">
                    Fälten är valfria. Lämna dem tomma om bolagets juridiska
                    namn och standardavsändare ska användas. Systemet ska inte
                    förifylla testnamn, färger eller kundportalnamn.
                  </p>
                  <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Publikt visningsnamn
                      </span>
                      <input
                        name="branding_display_name"
                        defaultValue={getBrandingValue(
                          branding,
                          "display_name",
                        )}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                        placeholder={company.name}
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Logotyp URL
                      </span>
                      <input
                        name="branding_logo_url"
                        defaultValue={getBrandingValue(branding, "logo_url")}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                        placeholder="Lämna tomt om logotyp saknas"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Primärfärg
                      </span>
                      <input
                        name="branding_primary_color"
                        defaultValue={getBrandingValue(
                          branding,
                          "primary_color",
                        )}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                        placeholder="Valfritt, t.ex. #047857"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        E-postadress i varumärkesprofilen
                      </span>
                      <input
                        name="branding_sender_email"
                        aria-describedby="branding-sender-email-help"
                        type="email"
                        defaultValue={getBrandingValue(
                          branding,
                          "sender_email",
                        )}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                        placeholder={
                          company.primary_contact_email ?? "namn@bolag.se"
                        }
                      />
                      <span id="branding-sender-email-help" className="text-xs text-slate-600">
                        Används inte som avsändare. Kundmejl skickas från adressen på sidan Avsändare och F-skatt.
                      </span>
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Kundportalnamn
                      </span>
                      <input
                        name="branding_customer_portal_name"
                        defaultValue={getBrandingValue(
                          branding,
                          "customer_portal_name",
                        )}
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3"
                        placeholder={company.name}
                      />
                    </label>
                    <div className="rounded-2xl border border-emerald-200 bg-white p-4 text-sm text-slate-700">
                      <div className="font-semibold text-slate-950">
                        Förhandslogik
                      </div>
                      <p className="mt-1 leading-6">
                        Tomma fält betyder att systemet använder bolagsnamn,
                        kontaktmail och standardtema i kommunikationen. Inga
                        testvärden sparas automatiskt.
                      </p>
                    </div>
                  </div>
                </AdminDisclosurePanel>

                <AdminDisclosurePanel id="company-ediel" title="Ediel och driftmiljö" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="mt-1 text-sm leading-6 text-slate-700">
                    Bolagets aktörsuppgifter på elmarknaden. De registreras och
                    ändras av Gridex vid driftsättning. Kontakta supporten om
                    något behöver ändras.
                  </p>
                  <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Ediel-id
                      </span>
                      <input
                        name="ediel_id"
                        defaultValue={company.ediel_id ?? ""}
                        readOnly
                        className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600"
                        placeholder="Bolagets Ediel-ID från Edielregistret"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Aktörsroll
                      </span>
                      <input
                        name="actor_role"
                        defaultValue={company.actor_role ?? ""}
                        readOnly
                        className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600"
                        placeholder="Ex. DDQ / ESP / BRP"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Avsändarens underadress
                      </span>
                      <input
                        name="sender_sub_address"
                        defaultValue={company.sender_sub_address ?? ""}
                        readOnly
                        className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600"
                        placeholder="T.ex. PRODAT, eller tom om ej registrerad"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        Ediel-mailbox
                      </span>
                      <input
                        name="ediel_mailbox"
                        defaultValue={company.ediel_mailbox ?? ""}
                        readOnly
                        className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium text-slate-700">Miljö</span>
                      {isLiveApproved ? null : <input type="hidden" name="operating_environment" value="test" />}
                      <select
                        name={isLiveApproved ? "operating_environment" : undefined}
                        disabled={!isLiveApproved}
                        defaultValue={
                          isLiveApproved
                            ? (company.operating_environment ?? "test")
                            : "test"
                        }
                        className="rounded-2xl border border-slate-300 bg-white px-4 py-3 disabled:bg-slate-100 disabled:text-slate-500"
                      >
                        <option value="test">Test</option>
                        <option value="production">Produktion</option>
                      </select>
                      {!isLiveApproved ? (
                        <span className="text-xs leading-5 text-amber-700">
                          Produktion visas först när superadmin har godkänt
                          go-live. Bolaget kan inte själv slå på live.
                        </span>
                      ) : null}
                    </label>
                  </div>
                </AdminDisclosurePanel>

                {canManageCompany ? <div className="lg:col-span-2 flex justify-end">
                  <button className="rounded-2xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
                    Spara bolagsuppgifter
                  </button>
                </div> : null}
              </CompanySettingsActionForm>


            </section>

            {canManageUsers ? <AdminDisclosurePanel id="invite-company-user" title="Bjud in användare" className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-700">Lägg till en ny användare i bolaget och välj roll direkt.</p>
              <CompanyUserInviteForm companyId={companyId} />
            </AdminDisclosurePanel> : null}

            <section id="company-team" className="scroll-mt-48 rounded-2xl border border-slate-200 bg-white shadow-sm lg:scroll-mt-32">
              <div className="border-b border-slate-200 px-6 py-5">
                <h2 className="text-lg font-semibold text-slate-950">
                  Bolagets användare och roller
                </h2>
                <p className="mt-1 text-sm text-slate-700">
                  {canManageUsers ? "Ändra namn, login-e-post och roll för användarna i bolaget, eller stäng av den som inte längre ska ha åtkomst." : "Visa användare och roller i bolaget."}
                </p>
              </div>

              <div className="divide-y divide-slate-100">
                {users.length === 0 ? (
                  <p className="px-6 py-8 text-sm text-slate-700">
                    Ingen användare är kopplad till bolaget ännu.
                  </p>
                ) : (
                  users.map((user) => {
                    const status = userStatus(user.status);
                    const isViewer = user.userId === context.userId;
                    const isOwner = user.membershipRole === COMPANY_OWNER_ROLE_OPTION.value;
                    const canEditUser = canManageUsers && (!isOwner || scope.isPlatformAdmin);
                    const userName = user.fullName || user.email || user.invitedEmail || "Användare";
                    return (
                    <AdminDisclosurePanel key={user.membershipId} id={`company-user-${user.membershipId}`} title={`${userName} · ${getCompanyUserRoleLabel(isOwner ? COMPANY_OWNER_ROLE_OPTION.value : user.roleKey)}${user.status && user.status !== "active" ? ` · ${status.label}` : ""}`} className="min-w-0 px-4 py-4 [&_summary]:break-words">
                    <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                      <span>{user.email ?? user.invitedEmail ?? user.userId} · {roleLabel(user.membershipRole)}</span>
                      {user.status ? <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span> : null}
                    </p>
                    <CompanySettingsActionForm
                      action={updateCompanyResponsibleUserAction}
                      canWrite={canEditUser}
                      className="mt-3 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3"
                    >
                      <input
                        type="hidden"
                        name="company_id"
                        value={companyId}
                      />
                      <input type="hidden" name="user_id" value={user.userId} />
                      <label className="grid gap-2 text-sm">
                        <span className="font-medium text-slate-700">Namn</span>
                        <input
                          name="full_name"
                          defaultValue={user.fullName ?? ""}
                          className="rounded-2xl border border-slate-300 px-4 py-3"
                        />
                      </label>
                      <label className="grid gap-2 text-sm">
                        <span className="font-medium text-slate-700">
                          Login e-post
                        </span>
                        <input
                          name="email"
                          type="email"
                          required
                          defaultValue={user.email ?? user.invitedEmail ?? ""}
                          className="rounded-2xl border border-slate-300 px-4 py-3"
                        />
                      </label>
                      <label className="grid gap-2 text-sm">
                        <span className="font-medium text-slate-700">
                          Systemroll
                        </span>
                        <select
                          name="role_key"
                          aria-label="Systemroll"
                          defaultValue={isOwner ? COMPANY_OWNER_ROLE_OPTION.value : user.roleKey ?? "company_admin"}
                          className="rounded-2xl border border-slate-300 px-4 py-3"
                        >
                          {(isOwner ? [COMPANY_OWNER_ROLE_OPTION] : COMPANY_USER_ROLE_OPTIONS).map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="lg:col-span-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                        <span>
                          {roleLabel(user.membershipRole)} ·{" "}
                          {isOwner ? null : <>{getCompanyUserRoleLabel(user.roleKey)} ·{" "}</>}
                          {user.email ?? user.userId}
                          {isOwner ? <span className="mt-1 block text-slate-600">Ägare utses och byts av Gridex.</span> : null}
                        </span>
                        {canEditUser ? <button className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white hover:bg-black">
                          Uppdatera ansvarig
                        </button> : null}
                      </div>
                    </CompanySettingsActionForm>
                    {canEditUser && !isViewer && user.status === "active" ? (
                      <details className="mt-3 rounded-2xl border border-rose-200 bg-rose-50/60 p-4 text-sm">
                        <summary className="cursor-pointer select-none font-semibold text-rose-900">Stäng av användaren</summary>
                        <p className="mt-2 text-slate-700">
                          {userName} kan inte längre logga in i bolaget. Inget raderas, och du kan återaktivera användaren senare.
                        </p>
                        <CompanySettingsActionForm
                          action={disableCompanyUserAction}
                          canWrite={canManageUsers}
                          className="mt-3 grid min-w-0 grid-cols-1 gap-3"
                        >
                          <input type="hidden" name="company_id" value={companyId} />
                          <input type="hidden" name="user_id" value={user.userId} />
                          <label className="grid gap-2 text-sm">
                            <span className="font-medium text-slate-700">Anledning</span>
                            <textarea
                              name="reason"
                              required
                              maxLength={500}
                              rows={2}
                              placeholder="Till exempel: slutat på bolaget"
                              className="rounded-2xl border border-rose-200 bg-white px-4 py-3"
                            />
                          </label>
                          <div className="flex justify-end">
                            <button className="rounded-2xl bg-rose-700 px-5 py-3 text-sm font-semibold text-white hover:bg-rose-800">
                              Bekräfta avstängning
                            </button>
                          </div>
                        </CompanySettingsActionForm>
                      </details>
                    ) : null}
                    {canEditUser && !isViewer && user.status === "disabled" ? (
                      <CompanySettingsActionForm
                        action={reactivateCompanyUserAction}
                        canWrite={canManageUsers}
                        className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm"
                      >
                        <input type="hidden" name="company_id" value={companyId} />
                        <input type="hidden" name="user_id" value={user.userId} />
                        <span className="text-slate-700">{userName} är avstängd och kan inte logga in i bolaget.</span>
                        <button className="rounded-2xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
                          Återaktivera
                        </button>
                      </CompanySettingsActionForm>
                    ) : null}
                    </AdminDisclosurePanel>
                    );
                  })
                )}
              </div>
            </section>
            <SourceStatementsSection
              companyId={companyId}
              environment={statementEnvironment}
              userId={context.userId}
              permissions={context.permissions}
              isPlatformAdmin={scope.isPlatformAdmin}
              users={users.filter((user) => user.status === "active").map((user) => ({ id: user.userId, name: user.fullName || user.email || "Namn saknas" }))}
            />
          </>
        )}
      </div>
    </div>
  );
}
