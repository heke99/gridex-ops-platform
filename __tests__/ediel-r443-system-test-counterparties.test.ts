import { beforeEach, expect, it, vi } from "vitest";
import {
  getEdielSystemTestSettings, requireEdielSystemTestRuntimeContext, saveEdielSystemTestSettings, saveEdielSystemTestSettingsTogether,
} from "@/lib/ediel/systemTestSettings";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: { from, rpc } }));

type Row = Record<string, unknown>;
const scope = { companyId: "A", actorRole: "supplier", testSuite: "AGT", messageFamily: "PRODAT",
  setupPackage: "agt_ddq_prodat_l", environmentType: "agt_test" } as const;
const portal = { id: "portal", company_id: "A", environment: "test", counterparty_role: "test_portal",
  is_active: true, lifecycle_status: "active", counterparty_ediel_id: "11111", email: "portal@example.invalid" };
const brp = { ...portal, id: "balance", counterparty_role: "brp", counterparty_ediel_id: "22222" };
let profile: Row, rows: Row[], changedAfterRead: Row | null;
let changeRole = "test_portal";
const writes = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  changeRole = "test_portal";
  changedAfterRead = null;
  rows = [{ ...portal }, { ...brp }];
  profile = { company_id: "A", environment: "test", test_suite: "AGT", actor_role: "supplier",
    message_family: "PRODAT", setup_package: scope.setupPackage, environment_type: "agt_test",
    is_active: true, test_portal_counterparty_id: portal.id, test_brp_counterparty_id: brp.id };
  from.mockImplementation((table: string) => {
    const filters: Row = {};
    let change: Row | null = null;
    const matches = () => {
      const all = table === "ediel_counterparties" ? rows : table === "ediel_system_test_settings" ? [profile]
        : table === "ediel_actor_settings" ? [{ id: "actor", company_id: "A", environment: "test", is_active: true,
          actor_role: profile.actor_role, actor_ediel_id: "33333" }] : [];
      return all.filter(row => Object.entries(filters).every(([key, value]) => row[key] === value));
    };
    function one() {
      const row = matches()[0];
      if (row && change) writes(row.id, change);
      return { data: row ?? null, error: null };
    }
    const query = {
      select: () => query, order: () => query, or: () => query,
      eq(key: string, value: unknown) { filters[key] = value; return query; },
      async limit(n: number) {
        const data = matches().slice(0, n).map(row => ({ ...row }));
        if (table === "ediel_counterparties" && changedAfterRead && filters.counterparty_role === changeRole) Object.assign(rows[filters.counterparty_role === "brp" ? 1 : 0], changedAfterRead);
        return { data, error: null };
      },
      insert: async () => ({ error: null }),
      update(payload: Row) { change = payload; return query; },
      maybeSingle: async () => one(),
      then(resolve: (result: ReturnType<typeof one>) => void) { resolve(one()); },
    };
    return query;
  });
});

it.each(["supplier", "esco"])("resolves the selected %s test portal and BRP only in the active company", async actorRole => {
  profile.actor_role = actorRole;
  profile.test_suite = "TGT";
  profile.environment_type = "tgt_test";
  profile.setup_package = actorRole === "supplier" ? "tgt_ddq_prodat_utilts" : "custom";
  const runtime = await requireEdielSystemTestRuntimeContext({ ...scope, actorRole, testSuite: "TGT",
    environmentType: "tgt_test", setupPackage: String(profile.setup_package) });
  expect(runtime).toMatchObject({ companyId: "A", actorEdielId: "33333", testPortalEdielId: "11111",
    testPortalEmail: portal.email, testBrpEdielId: "22222" });
});
it("allows an unconfigured optional BRP and consistent legacy aliases", async () => {
  profile.test_brp_counterparty_id = null;
  Object.assign(rows[0], { role: "test_portal", ediel_id: "11111", email_address: portal.email });
  await expect(requireEdielSystemTestRuntimeContext(scope)).resolves.toMatchObject({
    testPortalEdielId: "11111", testBrpEdielId: null,
  });
});
for (const index of [0, 1]) {
  const role = index === 0 ? "test_portal" : "brp";
  it.each([{ company_id: "B" }, { environment: "production" }, { counterparty_role: "grid_owner" },
    { role: "grid_owner" }, { email_address: "other@example.invalid" }, { is_active: false }, { lifecycle_status: "blocked" },
    { ediel_id: "44444" }, { counterparty_ediel_id: "" }])(
    "refuses a conflicting " + role + " reference %j", async conflict => {
      Object.assign(rows[index], conflict);
      await expect(getEdielSystemTestSettings(scope)).rejects.toThrow("systemtestmotpart");
      await expect(requireEdielSystemTestRuntimeContext(scope)).rejects.toThrow("systemtestmotpart");
    });
}
it.each([{ company_id: "B" }, { environment: "production" }, { counterparty_role: "brp" },
  { counterparty_ediel_id: "44444" }])("does not overwrite a reassigned portal %j", async conflict => {
  changedAfterRead = conflict;
  await expect(saveEdielSystemTestSettings({ ...scope, actorUserId: "operator", testPortalEdielId: "11111" }))
    .rejects.toThrow("systemtestmotpart");
  expect(writes).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalledWith("ediel_system_test_settings");
  expect(rpc).not.toHaveBeenCalled();
});
for (const timing of ["before", "after"]) {
  it.each([{ is_active: false }, { lifecycle_status: "blocked" }])(
    "does not reactivate a portal blocked " + timing + " selection %j", async conflict => {
      if (timing === "before") Object.assign(rows[0], conflict);
      else changedAfterRead = conflict;
      await expect(saveEdielSystemTestSettings({ ...scope, actorUserId: "operator", testPortalEdielId: "11111" }))
        .rejects.toThrow("systemtestmotpart");
      expect(writes).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalledWith("ediel_system_test_settings");
  expect(rpc).not.toHaveBeenCalled();
    });
}

it.each(["before", "after"])("keeps a BRP blocked %s selection", async timing => {
  changeRole = "brp";
  if (timing === "before") rows[1].lifecycle_status = "blocked";
  else changedAfterRead = { lifecycle_status: "blocked" };
  await expect(saveEdielSystemTestSettings({ ...scope, actorUserId: "operator",
    testPortalEdielId: "11111", testBrpEdielId: "22222" })).rejects.toThrow("systemtestmotpart");
  if (timing === "before") {
    expect(writes).not.toHaveBeenCalled();
  } else {
    expect(writes.mock.calls.map(([id]) => id)).toEqual(["portal"]);
    expect(writes.mock.calls[0][1]).not.toHaveProperty("is_active");
    expect(writes.mock.calls[0][1]).not.toHaveProperty("lifecycle_status");
  }
  expect(from).not.toHaveBeenCalledWith("ediel_system_test_settings");
  expect(rpc).not.toHaveBeenCalled();
});

it("switches settings and active configuration in one database call", async () => {
  rpc.mockResolvedValue({ data: { system_test_settings_id: "settings", configuration_snapshot_id: "snapshot" }, error: null });
  await saveEdielSystemTestSettings({ ...scope, actorUserId: "operator", testPortalEdielId: "11111", routeProfileId: "route" });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("canonical_switch_ediel_test_settings", expect.objectContaining({
    p_configuration_role: "supplier",
    p_settings: expect.objectContaining({ company_id: "A", route_profile_id: "route", sender_actor_setting_id: "actor", setup_package: scope.setupPackage, is_active: true }),
  }));
  expect(from).not.toHaveBeenCalledWith("ediel_active_test_configurations");
});
it("reports a refused switch", async () => {
  rpc.mockResolvedValue({ data: null, error: new Error("refused") });
  await expect(saveEdielSystemTestSettings({ ...scope, actorUserId: "operator", testPortalEdielId: "11111" })).rejects.toThrow("refused");
});
it("switches several packages in one call and reports a partial receipt", async () => {
  const input = { ...scope, actorUserId: "operator", testPortalEdielId: "11111", routeProfileId: "route" };
  rpc.mockResolvedValueOnce({ data: [1, 2].map(n => ({ system_test_settings_id: "s" + n, configuration_snapshot_id: "c" + n })), error: null });
  await expect(saveEdielSystemTestSettingsTogether([input, input])).resolves.toHaveLength(2);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("canonical_switch_ediel_test_settings_batch", { p_items: [1, 2].map(() => expect.objectContaining({
    configuration_role: "supplier", settings: expect.objectContaining({ company_id: "A", route_profile_id: "route" }) })) });
  rpc.mockResolvedValueOnce({ data: [{ system_test_settings_id: "s1" }], error: null });
  await expect(saveEdielSystemTestSettingsTogether([input, input])).rejects.toThrow("bekräftas");
});
