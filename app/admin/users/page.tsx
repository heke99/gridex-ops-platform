import { formatSwedishTime } from "@/lib/time/swedishTime"
import AdminActionsMenu from "@/components/admin/ui/AdminActionsMenu";
import AdminDisclosurePanel from "@/components/admin/ui/AdminDisclosurePanel";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import { getAdminUsers } from "@/lib/rbac/getAdminUsers";
import { getAllRoles } from "@/lib/rbac/getAllRoles";
import { getInternalRoleOptions, getRoleMeta } from "@/lib/rbac/catalog";
import AdminHeader from "@/components/admin/AdminHeader";
import {
  inviteUserAction,
  createUserAction,
  sendAdminPasswordResetAction,
  sendAdminConfirmationEmailAction,
  deleteUserCompletelyAction,
} from "./actions";

export const dynamic = "force-dynamic";

function formatDate(value: string | null | undefined) {
  if (!value) return "–";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return formatSwedishTime(date);
}

type ActionSearchParams = Record<string, string | string[] | undefined>;

function firstSearchValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function buildUsersActionRedirect(result: { ok: boolean; message: string }) {
  const key = result.ok ? "success" : "error";
  const message = result.message || (result.ok ? "Åtgärden sparades." : "Åtgärden misslyckades.");
  return `/admin/users?${key}=${encodeURIComponent(message)}`;
}

function ActionBanner({ success, error }: { success?: string; error?: string }) {
  if (!success && !error) return null;

  const isSuccess = Boolean(success);
  return (
    <div
      className={
        isSuccess
          ? "rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-sm font-medium text-emerald-800"
          : "rounded-3xl border border-red-200 bg-red-50 p-5 text-sm font-medium text-red-800"
      }
    >
      {success ?? error}
    </div>
  );
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams?: Promise<ActionSearchParams>;
}) {
  const context = await requirePlatformAdminAccess();
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const actionSuccess = firstSearchValue(resolvedSearchParams.success);
  const actionError = firstSearchValue(resolvedSearchParams.error);
  const [users, allRoles] = await Promise.all([getAdminUsers(), getAllRoles()]);
  const assignableRoles = getInternalRoleOptions(allRoles);

  const canWriteUsers = context.permissions.includes("users.write");
  const canManageRoles = context.permissions.includes("roles.manage");

  const userCount = users.length;
  const privilegedCount = users.filter((row) =>
    row.roles.some((role) => ["admin", "super_admin"].includes(role)),
  ).length;

  async function inviteUserFormAction(formData: FormData) {
    "use server";
    const result = await inviteUserAction(
      {} as Parameters<typeof inviteUserAction>[0],
      formData,
    );
    redirect(buildUsersActionRedirect(result));
  }

  async function createUserFormAction(formData: FormData) {
    "use server";
    const result = await createUserAction(
      {} as Parameters<typeof createUserAction>[0],
      formData,
    );
    redirect(buildUsersActionRedirect(result));
  }

  async function sendPasswordResetFormAction(formData: FormData) {
    "use server";
    const result = await sendAdminPasswordResetAction(
      {} as Parameters<typeof sendAdminPasswordResetAction>[0],
      formData,
    );
    redirect(buildUsersActionRedirect(result));
  }

  async function sendConfirmationEmailFormAction(formData: FormData) {
    "use server";
    const result = await sendAdminConfirmationEmailAction(
      {} as Parameters<typeof sendAdminConfirmationEmailAction>[0],
      formData,
    );
    redirect(buildUsersActionRedirect(result));
  }

  async function deleteUserCompletelyFormAction(formData: FormData) {
    "use server";
    const result = await deleteUserCompletelyAction(
      {} as Parameters<typeof deleteUserCompletelyAction>[0],
      formData,
    );
    redirect(buildUsersActionRedirect(result));
  }

  return (
    <div className="min-h-screen">
      <AdminHeader workspaceMode="platform"
        title="Användare och access"
        subtitle="Hantera interna konton, roller och individuella behörigheter. Kundrollen ska inte användas för intern adminåtkomst."
        userEmail={context.email}
      />

      <div className="min-w-0 space-y-4 p-4 lg:p-6 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full [&_label]:min-w-0 [&_label]:grid-cols-1">
        <ActionBanner success={actionSuccess} error={actionError} />

        <section className="grid grid-cols-2 gap-2 xl:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-sm font-medium text-slate-700">Interna konton</p>
            <p className="mt-1 text-2xl font-semibold text-slate-950">
              {userCount}
            </p>
            <p className="mt-2 text-sm text-slate-700">
              Auth-användare som idag finns i systemet.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-sm font-medium text-slate-700">
              Admin / super admin
            </p>
            <p className="mt-1 text-2xl font-semibold text-slate-950">
              {privilegedCount}
            </p>
            <p className="mt-2 text-sm text-slate-700">
              Högaccess-konton som bör hållas få och tydligt granskade.
            </p>
          </div>

          <div className="col-span-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 xl:col-span-1">
            <p className="text-sm font-medium text-amber-700">Kundrollen</p>
            <p className="mt-2 text-lg font-semibold text-amber-950">
              Inte för intern admin
            </p>
            <p className="mt-2 text-sm text-amber-800">
              Rollen <strong>customer</strong> ska inte användas i intern
              invite- eller accesshantering för adminytan.
            </p>
          </div>
        </section>

        {canWriteUsers ? (
          <section className="grid gap-6 xl:grid-cols-2">
            <AdminDisclosurePanel id="users-invite" title="Bjud in användare via e-post" className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4">
              <div className="border-b border-slate-200 px-6 py-5">
                <p className="mt-1 text-sm text-slate-700">
                  Skicka e-postinbjudan. Välj startroll direkt om du också har
                  rätt att hantera roller.
                </p>
              </div>

              <form
                action={inviteUserFormAction}
                className="grid min-w-0 grid-cols-1 gap-3 py-3 lg:grid-cols-3"
              >
                <label className="grid gap-2 md:col-span-1">
                  <span className="text-sm font-medium text-slate-700">
                    E-post
                  </span>
                  <input
                    type="email"
                    name="email"
                    required
                    placeholder="namn@bolag.se"
                    className="rounded-2xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-emerald-700"
                  />
                </label>

                <label className="grid gap-2 md:col-span-1">
                  <span className="text-sm font-medium text-slate-700">
                    Startroll
                  </span>
                  <select
                    name="roleId"
                    aria-label="Startroll"
                    defaultValue=""
                    disabled={!canManageRoles}
                    className="rounded-2xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-emerald-700 disabled:bg-slate-100 disabled:text-slate-700"
                  >
                    <option value="">Ingen roll ännu</option>
                    {assignableRoles.map((role) => {
                      const meta = getRoleMeta(role.key);
                      return (
                        <option key={role.id} value={role.id}>
                          {meta.label} ({role.key})
                        </option>
                      );
                    })}
                  </select>
                </label>

                <div className="flex items-end">
                  <button className="inline-flex w-full items-center justify-center rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-medium text-white transition hover:bg-emerald-800">
                    Skicka inbjudan
                  </button>
                </div>
              </form>
            </AdminDisclosurePanel>

            <AdminDisclosurePanel id="users-create" title="Skapa användare manuellt" className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4">
              <div className="border-b border-slate-200 px-6 py-5">
                <p className="mt-1 text-sm text-slate-700">
                  För intern personal när du vill skapa användaren direkt med
                  lösenord.
                </p>
              </div>

              <form
                action={createUserFormAction}
                className="grid min-w-0 grid-cols-1 gap-3 py-3 md:grid-cols-2"
              >
                <label className="grid gap-2">
                  <span className="text-sm font-medium text-slate-700">
                    Namn
                  </span>
                  <input
                    type="text"
                    name="fullName"
                    placeholder="För- och efternamn"
                    className="rounded-2xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-emerald-700"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-medium text-slate-700">
                    E-post
                  </span>
                  <input
                    type="email"
                    name="email"
                    required
                    placeholder="namn@bolag.se"
                    className="rounded-2xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-emerald-700"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-medium text-slate-700">
                    Lösenord
                  </span>
                  <input
                    type="text"
                    name="password"
                    required
                    minLength={10}
                    placeholder="Minst 10 tecken"
                    className="rounded-2xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-emerald-700"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-medium text-slate-700">
                    Startroll
                  </span>
                  <select
                    name="roleId"
                    aria-label="Startroll"
                    defaultValue=""
                    disabled={!canManageRoles}
                    className="rounded-2xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-emerald-700 disabled:bg-slate-100 disabled:text-slate-700"
                  >
                    <option value="">Ingen roll ännu</option>
                    {assignableRoles.map((role) => {
                      const meta = getRoleMeta(role.key);
                      return (
                        <option key={role.id} value={role.id}>
                          {meta.label} ({role.key})
                        </option>
                      );
                    })}
                  </select>
                </label>

                <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="text-sm text-slate-700">
                    Skapa konto kräver <code>users.write</code>. Att sätta roll
                    direkt kräver också <code>roles.manage</code>.
                  </p>
                  <button className="inline-flex items-center justify-center rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-medium text-white transition hover:bg-emerald-800">
                    Skapa konto
                  </button>
                </div>
              </form>
            </AdminDisclosurePanel>
          </section>
        ) : (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-amber-950">
              Endast läsbehörighet
            </h2>
            <p className="mt-2 text-sm text-amber-800">
              Du kan se användare här men du saknar <code>users.write</code>, så
              du kan inte bjuda in eller skapa konton.
            </p>
          </section>
        )}

        <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-5">
            <div>
              <h2 className="text-lg font-semibold text-slate-950">
                Alla användare
              </h2>
              <p className="mt-1 text-sm text-slate-700">
                Totalt {users.length} användare i systemet.
              </p>
            </div>

            <Link
              href="/admin/roles"
              className="inline-flex items-center rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Öppna roller och permissions
            </Link>
          </div>

          <div className="min-w-0">
            <table className="w-full table-fixed text-sm [&_td]:min-w-0 [&_td]:break-words max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-1 max-xl:[&_td]:px-4 max-xl:[&_td]:py-2 max-xl:[&_tbody_tr]:p-2">
              <thead className="sr-only bg-slate-50 xl:not-sr-only xl:table-header-group">
                <tr className="border-b border-slate-200">
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">
                    E-post
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">
                    Roller
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">
                    Auth-status
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">
                    Skapad
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">
                    Åtgärd
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-slate-100 transition hover:bg-slate-50"
                  >
                    <td className="px-6 py-4">
                      <div>
                        <p className="font-medium text-slate-900">
                          {row.email ?? "Saknar e-post"}
                        </p>
                        <details className="mt-1 text-xs text-slate-600"><summary className="cursor-pointer">Användar-id</summary><p className="mt-1 break-all">{row.id}</p></details>
                      </div>
                    </td>

                    <td className="px-6 py-4">
                      {row.roles.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {row.roles.map((role) => {
                            const meta = getRoleMeta(role);
                            return (
                              <span
                                key={role}
                                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700"
                                title={meta.description}
                              >
                                {meta.label}
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-slate-700">Inga roller</span>
                      )}
                    </td>

                    <td className="px-6 py-4">
                      <div className="space-y-2 text-xs text-slate-700">
                        <span
                          className={
                            row.email_confirmed_at
                              ? "inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700"
                              : "inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-800"
                          }
                        >
                          {row.email_confirmed_at
                            ? "E-post bekräftad"
                            : "E-post ej bekräftad"}
                        </span>
                        <p>
                          Senaste invite: {formatDate(row.last_invite_sent_at)}
                        </p>
                        <p>
                          Senaste reset:{" "}
                          {formatDate(row.last_password_reset_sent_at)}
                        </p>
                      </div>
                    </td>

                    <td className="px-6 py-4 text-slate-700">
                      {formatDate(row.created_at)}
                    </td>

                    <td className="px-6 py-4">
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/admin/users/${row.id}`}
                          className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 transition hover:bg-slate-50"
                        >
                          Öppna
                        </Link>
                        {canWriteUsers && row.email ? (
                          <AdminActionsMenu ariaLabel={`E-poståtgärder för ${row.email}`}>
                            <form action={sendPasswordResetFormAction}>
                              <input
                                type="hidden"
                                name="email"
                                value={row.email}
                              />
                              <button className="inline-flex items-center rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 font-medium text-blue-700 transition hover:bg-blue-100">
                                Skicka reset
                              </button>
                            </form>
                            {!row.email_confirmed_at ? (
                              <form action={sendConfirmationEmailFormAction}>
                                <input
                                  type="hidden"
                                  name="email"
                                  value={row.email}
                                />
                                <button className="inline-flex items-center rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 font-medium text-amber-800 transition hover:bg-amber-100">
                                  Skicka confirm
                                </button>
                              </form>
                            ) : null}
                          </AdminActionsMenu>
                        ) : null}
                        {canWriteUsers ? (
                          <details className="rounded-xl border border-red-200 px-3 py-2 text-sm text-red-700"><summary className="cursor-pointer font-medium">Radera</summary><form action={deleteUserCompletelyFormAction}>
                            <input type="hidden" name="user_id" value={row.id} />
                            <button className="inline-flex items-center rounded-xl border border-red-200 bg-red-50 px-4 py-2 font-medium text-red-700 transition hover:bg-red-100">
                              Radera användare
                            </button>
                          </form></details>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
