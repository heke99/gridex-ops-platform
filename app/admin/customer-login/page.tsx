import CustomerLoginStatus from "@/components/admin/customer-login/CustomerLoginStatus";
import AdminHeader from "@/components/admin/AdminHeader";
import CustomerLoginSetup, { type CustomerLoginProviderView } from "@/components/admin/customer-login/CustomerLoginSetup";
import { isPlatformAdminContext, requireAdminPageKeyAccess } from "@/lib/admin/guards";
import { resolveAdminSelectedCompanyReadScope } from "@/lib/tenant/adminScope";
import { readCustomerIdentityRequired } from "@/lib/customer-portal/identityRequirement";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { tenantKeyAudience, tenantKeyIssuer } from "@/lib/customer-portal/identityProviderSetup";

export const dynamic = "force-dynamic";

export default async function CustomerLoginPage() {
  const context = await requireAdminPageKeyAccess("company.settings");
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true });
  const companyId = scope.companyId;

  let providers: CustomerLoginProviderView[] = [];
  let unavailable = false;
  let identityRequired = false;
  if (companyId) {
    const { data, error } = await tenantSelect(
      companyId,
      "tenant_customer_identity_providers",
      "purpose,kind,display_name,issuer,audience,enforcement,last_tested_at,last_test_result",
    )
      .eq("is_active", true);
    if (error) unavailable = true;
    else providers = (data as CustomerLoginProviderView[] | null) ?? [];
    try {
      identityRequired = await readCustomerIdentityRequired(companyId);
    } catch (readError) {
      console.error("[customer-login] identity requirement could not be read", readError);
      unavailable = true;
    }
  }

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Kundinloggning"
        subtitle="Kontrollera kundernas och personalens identitet från ert eget system."
        userEmail={context.email}
      />
      <main className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
        {!companyId ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Kontot saknar aktiv bolagskoppling. Koppla användaren till ett bolag först.
          </section>
        ) : unavailable ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Inloggningens status kunde inte läsas. Försök igen eller kontakta support.
          </section>
        ) : !isPlatformAdminContext(context) ? (
          <CustomerLoginStatus providers={providers} identityRequired={identityRequired} />
        ) : (
          <details className="rounded-2xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Teknisk inloggningskonfiguration · superadmin</summary>
          <div className="mt-3">
          <CustomerLoginSetup
            companyId={companyId}
            providers={providers}
            identityRequired={identityRequired}
            tenantKeyIssuer={tenantKeyIssuer(companyId)}
            tenantKeyAudience={tenantKeyAudience(companyId)}
          />
          </div>
          </details>
        )}
      </main>
    </div>
  );
}
