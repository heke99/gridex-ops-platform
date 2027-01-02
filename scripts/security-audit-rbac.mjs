#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import sourceFamily from "./lib/read-source-family.cjs";
import staffUserAudit from "./lib/staff-user-rbac-audit.cjs";

const { readSourceFamily } = sourceFamily;
const { auditStaffUserCommandBoundary } = staffUserAudit;

const root = process.cwd();
const failures = [];
const warnings = [];

function read(rel) {
  return readSourceFamily(root, rel);
}

function exists(rel) {
  return fs.existsSync(path.join(root, rel));
}

function mustContain(rel, needle, label = needle) {
  if (!exists(rel)) {
    failures.push(`${rel} saknas`);
    return;
  }
  const text = read(rel);
  if (!text.includes(needle)) failures.push(`${rel} saknar: ${label}`);
}

function mustNotContain(rel, needle, label = needle) {
  if (!exists(rel)) return;
  const text = read(rel);
  if (text.includes(needle))
    failures.push(`${rel} innehåller förbjudet mönster: ${label}`);
}

mustContain("lib/admin/guards.ts", "requirePlatformAdminAccess");
mustContain("lib/admin/guards.ts", "requirePlatformAdminActionAccess");
mustContain("lib/admin/guards.ts", "isPlatformAdminContext");
mustContain("lib/admin/guards.ts", "return input.roles.some");
mustNotContain(
  "lib/admin/guards.ts",
  "input.permissions.includes('tenants.write')",
  "platform access via tenants.write",
);
mustNotContain(
  "lib/admin/guards.ts",
  "input.permissions.includes('roles.manage')",
  "platform access via roles.manage",
);
mustNotContain(
  "proxy.ts",
  "permissions.includes('tenants.write')",
  "proxy platform access via tenants.write",
);
mustContain("app/dashboard/page.tsx", "isPlatformAdmin ?");
mustContain("app/dashboard/page.tsx", 'href="/admin/company-settings"');
mustNotContain(
  "app/dashboard/page.tsx",
  'title="Admin Console"',
  "company dashboard hardcoded Admin Console card",
);
mustNotContain(
  "app/dashboard/page.tsx",
  'title="Företag och användare"',
  "company dashboard hardcoded company onboarding card",
);
mustNotContain(
  "app/admin/company-settings/page.tsx",
  "href={`/admin/companies/${companyId}`}",
  "company settings link to platform company detail",
);
// OPS actions now adapt the shared commands. Keep the known-role parser at
// its canonical owner and require every adapter/command/native guard edge.
failures.push(...auditStaffUserCommandBoundary({
  actions: read("app/admin/companies/actions.ts"),
  commands: read("lib/tenant/staffCommands.ts"),
  roles: read("lib/tenant/companyUserRoles.ts"),
  sql: read("supabase/migrations/20261004083640_staff_user_commands.sql"),
}));
mustContain("proxy.ts", "isPlatformAdminPath");
mustContain("proxy.ts", "pathname === '/admin/companies'");
mustContain("proxy.ts", "pathname === '/admin/users'");
mustContain("proxy.ts", "pathname === '/admin/roles'");
mustContain("proxy.ts", "pathname.startsWith('/admin/platform/')");
mustContain(
  "supabase/migrations/20260520_batch_6e_hard_platform_roles_only.sql",
  "gridex_user_is_platform_admin",
);
mustContain(
  "supabase/migrations/20260520_batch_6e_hard_platform_roles_only.sql",
  "r.key not in ('super_admin', 'superadmin', 'platform_admin')",
);
mustContain(
  "supabase/migrations/20260520_batch_6e_hard_platform_roles_only.sql",
  "p.key in ('tenants.write', 'permissions.manage', 'roles.manage')",
);
mustContain("app/admin/companies/page.tsx", "requirePlatformAdminAccess");
mustContain(
  "app/admin/companies/actions.ts",
  "requirePlatformAdminActionAccess",
);
mustContain("app/admin/companies/actions.ts", "assertCanManageCompanyUsers");
mustNotContain(
  "app/admin/companies/actions.ts",
  "requireAdminActionAccess({ anyOf: ['tenants.write', 'users.write'] })",
  "tenants.write OR users.write på company governance",
);
mustContain("app/admin/users/page.tsx", "requirePlatformAdminAccess");
mustContain("app/admin/users/actions.ts", "requirePlatformAdminActionAccess");
mustContain("app/admin/users/[id]/page.tsx", "requirePlatformAdminAccess");
mustContain(
  "app/admin/users/[id]/actions.ts",
  "requirePlatformAdminActionAccess",
);
mustContain("app/admin/roles/page.tsx", "requirePlatformAdminAccess");
mustContain("lib/admin/navigation.ts", "platformOnly?: boolean");
mustContain("lib/admin/navigation.ts", "if (item.platformOnly && !context.isPlatformAdmin) return false");
mustContain("components/admin/AdminSidebar.tsx", "getAdminNavigationGroups");
mustContain("components/admin/AdminSidebar.tsx", "isPlatformAdmin");
mustContain("app/admin/page.tsx", "isPlatformAdminContext");
mustContain("app/admin/page.tsx", 'href="/admin/company-settings"');
mustContain("lib/ediel/summary.ts", "companyId?: string | null");
mustContain(
  "app/admin/platform/ediel/rules/page.tsx",
  "requirePlatformAdminAccess",
);
mustContain(
  "app/admin/platform/ediel/versions/page.tsx",
  "requirePlatformAdminAccess",
);
mustContain(
  "app/admin/platform/ediel/routes/page.tsx",
  "requirePlatformAdminAccess",
);

mustContain("lib/tenant/entityGuards.ts", "loadCustomerTenantContext");
mustContain("lib/tenant/entityGuards.ts", "assertCompanyAccessForGuard");
mustContain("lib/tenant/entityGuards.ts", "assertCustomerSiteTenant");
mustContain("lib/tenant/entityGuards.ts", "assertMeteringPointTenant");
mustContain(
  "app/admin/customers/[id]/actions.ts",
  "requireCustomerMutationContext",
);
mustContain(
  "app/admin/customers/[id]/actions.ts",
  "assertCustomerSiteTenant",
);
mustContain(
  "app/admin/customers/[id]/actions.ts",
  "assertPowerOfAttorneyTenant",
);
mustContain(
  "app/admin/customers/[id]/switch-actions.ts",
  "assertCompanyAccessForGuard",
);
mustContain(
  "app/admin/customers/[id]/switch-create-actions.ts",
  "const companyId = await assertCompanyAccessForGuard(site.company_id, guard)",
);
mustContain(
  "app/admin/customer-info-requests/actions.ts",
  "communication.send",
);
mustContain(
  "lib/onboarding/infoRequests.ts",
  "const anchors = await resolveCustomerInfoRequestAnchors",
);
mustContain(
  "supabase/migrations/20260526_debug_batch_2_tenant_rbac_server_actions.sql",
  "gridex_debug_batch2_tenant_policy_gaps_v",
);
mustContain(
  "supabase/migrations/20260526_debug_batch_2_tenant_rbac_server_actions.sql",
  "customer_info_requests",
);
mustContain(
  "supabase/migrations/20260526_debug_batch_2_tenant_rbac_server_actions.sql",
  "power_of_attorney_scopes",
);

const reviewedServiceClientFiles = new Set([
  // Reviewed 2027-01-01. The narrow signing check reads membership status
  // only for the signed-in actor and matching selected company.
  "app/admin/customers/[id]/contracts/[contractId]/signature/policy.ts",
  // Platform superadmin only. The message lookup is company-scoped and the RPC
  // rechecks the actor, company, trial evidence and production message.
  "app/admin/platform/go-live/ai-list-trial-actions.ts",
  // Contracts read + write in the selected company. The RPC checks the
  // member's authority and the agreement's company and revision again.
  "app/admin/contracts/grid-owners/actions.ts",
  // Session-selected company, operational write guard, export or pricing
  // permission. The RPC binds the connection, environment and current actor.
  "app/admin/billing/integrations/capway/actions.ts",
  // Reviewed 2026-12-30. The page checks platform access and the signed-in
  // superadmin through ediel_list_ca_root_decisions_v1 before reading the
  // session-selected active company. Each inventory page checks access again.
  // No company identifier from the URL, registration, approval or send action.
  "app/admin/ediel/certificate-trust/platform/recipients/page.tsx",
  // Reviewed 2026-12-24 (R44.5.6, agent onboarding and last resort):
  //  - kontaktprofil, ny-elhandlare: every page and action starts with requirePlatformAdminAccess or
  //    requirePlatformAdminActionAccess. customer.tsx and areas.tsx are rendered only by those pages
  //    and read the one chosen company. Writes go through RPCs that get the signed-in actor.
  //  - ombud/evidence.tsx and publication.tsx are rendered only by the ombud page, after its platform guard.
  //  - anslutningsstatus: communication.read, and a non-platform reader needs an active membership in
  //    the company of the session. The service reads only cover the companies that passed.
  //  - last-resort: requireAdminActionAccess or requireAdminPageAccess with the last resort permissions.
  //    The company comes from the session, and the RPCs check the actor again.
  "app/admin/ediel/anslutningsstatus/page.tsx",
  "app/admin/ediel/kontaktprofil/actions.ts",
  "app/admin/ediel/kontaktprofil/customer.tsx",
  "app/admin/ediel/kontaktprofil/page.tsx",
  "app/admin/ediel/last-resort/actions.ts",
  "app/admin/ediel/last-resort/areas/roles.tsx",
  "app/admin/ediel/ny-elhandlare/actions.ts",
  "app/admin/ediel/ny-elhandlare/area-actions.ts",
  "app/admin/ediel/ny-elhandlare/areas.tsx",
  "app/admin/ediel/ny-elhandlare/transfer-action.ts",
  // 14.3: sidan kräver plattformsadministratör och gridex_agent_handover_followup_v1 prövar det igen. Bara antal per bolag och uppdrag.
  "app/admin/ediel/ombud/HandoverFollowup.tsx",
  // 14.5: visar bara körstatus. gridex_admin_internal_job_status_v1 kräver superadministratör och nekar annars hela läsningen.
  "app/admin/system-health/internalJobPanel.tsx",
  // Reviewed 2027-01-01 (81): the page calls requireAdminPageAccess first. The panel only calls
  // gridex_admin_scheduled_outcomes_v1, which refuses everyone but an active super admin
  // (actor_is_super_admin_v1) and returns job paths and times, never company or customer data.
  "app/admin/system-health/scheduledJobPanel.tsx",
  // 13.9: båda åtgärderna kräver plattformsadministratör. Klienten anropar bara gridex_resolve_ediel_review_v1, som prövar
  // personen, bolaget, ärendet och versionen igen. Valt bolag måste vara ärendets bolag och kunna skrivas av användaren.
  "app/admin/ediel/unresolved/manualActions.ts",
  "app/admin/ediel/ombud/evidence.tsx",
  "app/admin/ediel/ombud/publication.tsx",
  // Reviewed 2026-12-22 (R44.3): energy-sharing/s-mode-actions. Activation evidence requires
  //    requirePlatformAdminActionAccess, every other action requireAdminActionAccess with the
  //    energy sharing permission. The company comes from the session (requireOperationalCompanyId)
  //    and must equal the access company. The service client only calls gridex_ediel_smode_* RPCs
  //    with that company and actor, and each function checks the actor again.
  "app/admin/ediel/energy-sharing/s-mode-actions.ts",
  // Reviewed 2026-12-23 (R44.5.6): production-actions requires requirePlatformAdminActionAccess in every
  //    action. vat-status-actions requires assertUserCanOperateCompany for the stated company and the
  //    protected customer check. Both only call RPCs that check the actor again.
  "app/admin/companies/[id]/production-actions.ts",
  "app/admin/customers/[id]/vat-status-actions.ts",
  // Reviewed 2026-12-08 (step-3 train PR #1354):
  //  - ediel/ombud page + actions: requirePlatformAdminAccess / requirePlatformAdminActionAccess
  //    before any service read or audit insert; reads filter by the chosen company_id, writes go
  //    through SQL that checks the relation belongs to that company (G2-D-OMBUD-AVTAL).
  //  - operations/lagkrav/actions: requireAdminActionAccess(masterdata.write) + tenant read scope;
  //    the task is read under the user's RLS and canWriteOperationTaskCompany must pass before the
  //    service audit insert, which uses that task's company_id.
  "app/admin/ediel/ombud/actions.ts",
  "app/admin/ediel/ombud/page.tsx",
  // Reviewed 2026-12-10 (combined train PR #1362, step 12): ny-elhandlare page calls
  // requirePlatformAdminAccess before any service read; the onboarding state is read for the one
  // chosen company_id, and the agent's peers are listed by that agent's actor id (platform admin view).
  "app/admin/ediel/ny-elhandlare/page.tsx",
  "app/admin/operations/lagkrav/actions.ts",
  // Reviewed 2026-12-01 (integration regression): each file guards first and
  // filters by the selected company; tenant users always carry a company
  // (resolveAdminSelectedCompanyReadScope throws otherwise), only platform
  // admins may read across tenants.
  //  - billing/integrations: requireAdminPageKeyAccess + exact-count queues (OPS-1711-03, b286bb2ec)
  //  - ediel/messages: requirePlatformAdminAccess + keyset page (OPS-1711-30, d09afcb50)
  //  - ediel/outbox/actions: requireEdielSendActionAccess + owned item by company_id (919053cef)
  //  - pricing/price-plans: requirePlatformAdminAccess + keyset versions (OPS-1711-04, 743c1f8bf)
  "app/admin/billing/integrations/page.tsx",
  "app/admin/ediel/messages/page.tsx",
  "app/admin/ediel/outbox/actions.ts",
  "app/admin/pricing/price-plans/page.tsx",
  // Reviewed 2026-07-03 (production readiness audit): each file guards access
  // via requirePlatformAdminActionAccess / requirePlatformAdminAccess /
  // requireAdminActionAccess / requireAdminPageKeyAccess (+ tenant read scope
  // where applicable) before any supabaseService usage.
  "app/admin/companies/[id]/company-profile-actions.ts",
  "app/admin/companies/[id]/email-automation-actions.ts",
  "app/admin/companies/[id]/legal-actions.ts",
  "app/admin/customers/[id]/business-actions.ts",
  "app/admin/ediel/auto-readiness/actions.ts",
  "app/admin/ediel/auto-readiness/page.tsx",
  // Reviewed 2026-12-24: every action calls requireAdminActionAccess first and
  // reads and writes inside guard.companyId. Approval needs a platform admin,
  // checked here and again in the database function.
  "app/admin/ediel/bilateral-prodat-sources/actions.ts",
  "app/admin/ediel/bilateral-prodat-sources/page.tsx",
  "app/admin/facility-requests/actions.ts",
  "app/admin/manual-mailboxes/actions.ts",
  "app/admin/manual-mailboxes/page.tsx",
  "app/admin/messages/[id]/page.tsx",
  "app/admin/messages/page.tsx",
  "app/admin/network-owners/[id]/contact-channels/actions.ts",
  // Reviewed 2026-08-10: the platform-admin guard runs before the global
  // actor-registry import-history read; the service client is not tenant-facing.
  "app/admin/network-owners/page.tsx",
  "app/admin/platform/companies/[companyId]/testing/page.tsx",
  "app/admin/platform/customers/archived/page.tsx",
  "app/admin/platform/ediel/messages/page.tsx",
  "app/admin/platform/legal-templates/actions.ts",
  // Reviewed 2026-08-14: both go-live mutations call
  // requirePlatformAdminActionAccess before any service-client access. Tenant
  // website provisioning is company-id scoped and canonical/runtime gated;
  // certification writes are current-engine scoped, evidence-validated and
  // audit logged. No ordinary tenant-admin path can invoke these mutations.
  "app/admin/platform/go-live/actions.ts",
  // Reviewed 2026-12-24: the switch is read with the session client and its
  // company passes assertCompanyAccessForGuard before the service client runs.
  // The database function checks the handler's two permissions again.
  "app/admin/operations/switches/[id]/start-actions.ts",
  // Reviewed 2026-07-27: contracts/page obtains contracts.read and resolves an
  // operational company scope before its tenant-scoped readiness RPC.
  "app/admin/contracts/page.tsx",
  // Portfolio settlement pages use an authenticated admin context, then the
  // database permission RPCs scope every read/write by actor, company and
  // portfolio. The service client never bypasses those domain checks.
  "app/admin/pricing/portfolio-settlements/actions.ts",
  "app/admin/pricing/portfolio-settlements/page.tsx",
  "app/admin/website-applications/[id]/page.tsx",
  "app/admin/audit/page.tsx",
  "app/admin/agreements/grid-owners/actions.ts",
  "app/admin/agreements/grid-owners/documents/route.ts",
  "app/admin/agreements/grid-owners/page.tsx",
  "app/admin/billing/import/actions.ts",
  "app/admin/billing/import/page.tsx",
  // Reviewed 2026-08-18: billing integration access is permission-gated and
  // company-scoped before the service client is used. Signature/customer pages
  // likewise resolve the operational company and assert entity tenant scope
  // before any service-role read/write; mutations have their own write guard.
  "app/admin/billing/integrations/actions.ts",
  "app/admin/customers/[id]/contracts/[contractId]/signature/actions.ts",
  "app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx",
  "app/admin/customers/[id]/layout.tsx",
  "app/admin/customers/duplicates/actions.ts",
  "app/admin/platform/actor-testing/actions.ts",
  "app/admin/platform/go-live/[companyId]/route-wizard/actions.ts",
  "app/admin/platform/go-live/[companyId]/route-wizard/page.tsx",
  "app/admin/cis/actions.ts",
  "app/admin/companies/actions.ts",
  "app/admin/companies/[id]/ediel-actions.ts",
  "app/admin/companies/[id]/email-actions.ts",
  "app/admin/companies/[id]/email-template-actions.ts",
  "app/admin/companies/[id]/page.tsx",
  "app/admin/companies/[id]/TenantPlatformControls.tsx",
  "app/admin/companies/[id]/tenant-platform-actions.ts",
  "app/admin/company-settings/actions.ts",
  // Reviewed 2026-08-02: platform-admin guard precedes the service-only
  // canonical profile RPC; the RPC independently verifies actor and tenant.
  "app/admin/ediel/settings/actions.ts",
  "app/admin/contracts/actions.ts",
  "app/admin/customers/[id]/actions.ts",
  "app/admin/customers/[id]/document-actions.ts",
  "app/admin/customers/[id]/grid-owner-import-actions.ts",
  "app/admin/customers/[id]/profile-actions.ts",
  "app/admin/customers/[id]/switch-create-actions.ts",
  "app/admin/customers/actions.ts",
  "app/admin/customers/page.tsx",
  "app/admin/controltower/page.tsx",
  "app/admin/ediel/control-tower/page.tsx",
  "app/admin/data-quality/page.tsx",
  "app/admin/ediel/actors/actions.ts",
  "app/admin/ediel/actors/page.tsx",
  "app/admin/ediel/certificates/actions.ts",
  "app/admin/ediel/certificates/page.tsx",
  "app/admin/ediel/mailboxes/page.tsx",
  "app/admin/ediel/portal-feedback/actions.ts",
  "app/admin/ediel/readiness/actions.ts",
  "app/admin/ediel/readiness/page.tsx",
  "app/admin/ediel/route-readiness/actions.ts",
  "app/admin/ediel/route-readiness/page.tsx",
  "app/admin/ediel/routes/page.tsx",
  "app/admin/ediel/rule-profiles/actions.ts",
  "app/admin/ediel/actions.ts",
  "app/admin/ediel/agt/actions.ts",
  "app/admin/ediel/system-tests/actions.ts",
  "app/admin/ediel/system-tests/page.tsx",
  "app/admin/ediel/test-center/actions.ts",
  "app/admin/ediel/test-center/page.tsx",
  "app/admin/ediel/system-tests/cases/[id]/page.tsx",
  "app/admin/inbound-mail/[id]/page.tsx",
  "app/admin/inbound-mail/actions.ts",
  "app/admin/inbound-mail/page.tsx",
  "app/admin/operations/actions.ts",
  "app/admin/operations/control-actions.ts",
  "app/admin/platform/api-clients/actions.ts",
  "app/admin/platform/api-clients/page.tsx",
  "app/admin/platform/data-cleanup/actions.ts",
  "app/admin/system/auth-diagnostics/page.tsx",
  "app/admin/system-health/page.tsx",
  "app/admin/outbound/unresolved/actions.ts",
  "app/admin/users/[id]/actions.ts",
  "app/admin/users/actions.ts",
  "app/admin/webhooks/actions.ts",
  "app/admin/website-applications/actions.ts",
  // Reviewed 2026-10-03: Ediel source workspaces read service-only tenant
  // tables after requireAdminPageAccess, filtered on access.companyId.
  "app/admin/ediel/ai-purpose-sources/page.tsx",
  "app/admin/ediel/customer-source-agreements/page.tsx",
  "app/admin/ediel/network-registry-sources/page.tsx",
  // Read-only supply-end disposition. The page requires cases access, binds
  // the projected case and source to one company, and verifies the RPC receipt.
  "app/admin/ediel/operational-cases/page.tsx",
  "app/admin/ediel/regulated-supply/page.tsx",
  "app/admin/ediel/requested-customer-changes/page.tsx",
]);

const serviceClientFiles = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".next" ||
      entry.name === ".git"
    )
      continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name)) {
      const rel = path.relative(root, full);
      const text = fs.readFileSync(full, "utf8");
      if (text.includes("supabaseService") && rel.startsWith("app/admin/"))
        serviceClientFiles.push(rel);
    }
  }
}
walk(path.join(root, "app"));

const reviewOwnerPath = (rel) => rel.replace(/\.part-\d+(?=\.(?:ts|tsx)$)/, "");
const isReviewedServiceClientFile = (rel) =>
  reviewedServiceClientFiles.has(rel) ||
  reviewedServiceClientFiles.has(reviewOwnerPath(rel));

const unreviewedServiceClientFiles = serviceClientFiles
  .filter((rel) => !isReviewedServiceClientFile(rel))
  .sort((a, b) => a.localeCompare(b));
const removedReviewedServiceClientFiles = [...reviewedServiceClientFiles]
  .filter(
    (rel) =>
      !serviceClientFiles.some(
        (serviceClientFile) => reviewOwnerPath(serviceClientFile) === rel,
      ),
  )
  .sort((a, b) => a.localeCompare(b));

if (unreviewedServiceClientFiles.length > 0) {
  failures.push(
    `Ogranskad supabaseService i app/admin: ${unreviewedServiceClientFiles.join(", ")}`,
  );
}

if (removedReviewedServiceClientFiles.length > 0) {
  warnings.push(
    `Service-client review-listan innehåller filer som inte längre använder supabaseService: ${removedReviewedServiceClientFiles.join(", ")}`,
  );
}

if (failures.length > 0) {
  console.error("RBAC audit failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  for (const warning of warnings) console.warn(`warning: ${warning}`);
  process.exit(1);
}

console.log(
  `RBAC audit passed: ${24 + warnings.length} checks, ${warnings.length} warning(s).`,
);
for (const warning of warnings) console.warn(`warning: ${warning}`);
