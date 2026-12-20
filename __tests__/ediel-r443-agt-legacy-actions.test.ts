import { beforeEach, expect, it, vi } from "vitest";

// These exported actions have no current UI consumer. Exercise the actions,
// stored-wire profile, actor run selection and TGT registry, with IO replaced.
const io = vi.hoisted(() => ({
  access: vi.fn(), company: vi.fn(), operational: vi.fn(), runtime: vi.fn(), load: vi.fn(),
  from: vi.fn(), rpc: vi.fn(), attach: vi.fn(), event: vi.fn(), respond: vi.fn(), send: vi.fn(),
  runs: [] as Record<string, unknown>[],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }));
vi.mock("@/lib/ediel/actionAccess", () => ({ requireEdielWriteActionAccess: io.access }));
vi.mock("@/lib/admin/guards", () => ({ isPlatformAdminContext: () => false }));
vi.mock("@/lib/tenant/scope", () => ({ assertUserCanOperateCompany: io.company, isMissingRelationError: () => false }));
vi.mock("@/lib/tenant/governance", () => ({ requireCompanyOperationalForWrites: io.operational }));
vi.mock("@/lib/ediel/orchestrator", () => ({ sendQueuedEdielMessage: io.send }));
vi.mock("@/lib/ediel/db", () => ({
  getEdielMessageById: io.load, attachEdielMessageToTestRun: io.attach, createEdielMessageEvent: io.event,
  listEdielTestRunMessages: async () => [], listEdielMessagesByIds: async () => [],
}));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: { from: io.from, rpc: io.rpc } }));
vi.mock("@/lib/ediel/testing/agtEngine", () => ({ createEdielSupplierAgtResponsesForInbound: io.respond }));
vi.mock("@/lib/ediel/systemTestSettings", () => ({ requireEdielSystemTestRuntimeContext: io.runtime }));
import { createEdielAgtResponsesForInboundAction as reply, attachEdielMessageToTestRunAction as attach }
  from "@/app/admin/ediel/actions.part-2";

const run = {
  id: "run", company_id: "A", test_case_code: "L2", test_suite: "PRODAT", role_code: "supplier", actor_role: "supplier",
  status: "running", is_stale: false, approval_version: "2026A", rulebook_version: "rulebook-2026A",
  message_family: "PRODAT", business_code: "Z04", message_variant: null, environment: "test", environment_type: "agt_test",
  configuration_snapshot_id: "snapshot", configuration_hash: "hash",
  created_at: "2026-12-20T09:00:00Z", started_at: "2026-12-20T09:00:00Z",
};
const source = {
  message_received_at: "2026-12-20T09:00:00.000001Z",
  id: "source", company_id: "A", direction: "inbound", status: "received", message_family: "PRODAT", message_code: "Z04",
  environment: "test", test_flag: 1, created_at: "2026-12-20T09:00:01Z", sender_ediel_id: "22222", receiver_ediel_id: "11111",
  raw_payload: "UNB+UNOC:3+22222:ZZ+11111:ZZ+261220:0900+A'UNH+1+PRODAT:D:96A:UN'BGM+Z04+1'UNT+3+1'UNZ+1+A'",
};
function form() {
  const f = new FormData();
  for (const [k,v] of Object.entries({ testRunId: "run", sourceMessageId: "source", testCaseCode: "L2",
    edielMessageId: "source", stepNo: "1", expectedDirection: "inbound", expectedCode: "Z04", expectedFamily: "PRODAT" })) f.set(k,v);
  return f;
}
beforeEach(() => {
  vi.resetAllMocks();
  io.runs = [run];
  io.access.mockResolvedValue({ userId: "actor" });
  io.runtime.mockResolvedValue({ companyId: "A", testSuite: "AGT", actorEdielId: "11111", testPortalEdielId: "22222" });
  io.load.mockResolvedValue(source);
  io.rpc.mockResolvedValue({ data: {}, error: null });
  io.respond.mockResolvedValue([{ id: "draft", direction: "outbound", status: "draft" }]);
  io.from.mockImplementation((table: string) => {
    let rows: Record<string, unknown>[] = table === "ediel_test_runs" ? io.runs : table === "companies" ? [{ id: "A" }] : [];
    return {
      select() { return this; }, order() { return this; },
      eq(key: string, value: unknown) { rows = rows.filter(row => row[key] === value); return this; },
      limit(size: number) { rows = rows.slice(0, size); return this; },
      maybeSingle() { return { data: rows[0] ?? null, error: null }; },
      then(resolve: (result: unknown) => void) { resolve({ data: rows, error: null }); },
    };
  });
});
function untouched() {
  for (const effect of [io.attach, io.respond, io.event, io.rpc, io.send]) expect(effect).not.toHaveBeenCalled();
}
it.each([{ rulebook_version: "2026A" }, { company_id: "B" }, { is_stale: true }, { status: "passed" },
  { environment_type: "tgt_test" }, { configuration_hash: null }, { started_at: "2026-12-20T09:00:01.000001Z" }])(
  "does not attach or draft from an ineligible manual run %j", async change => {
    io.runs = [{ ...run, ...change }];
    await expect(reply(form())).rejects.toThrow();
    untouched();
  });
it("does not substitute a newer run for the requested one", async () => {
  io.runs = [{ ...run, id: "new", created_at: "2026-12-20T09:00:00.010000Z" }, run];
  await expect(reply(form())).rejects.toThrow();
  untouched();
});
it("requires a run before responding", async () => {
  const f = form(); f.delete("testRunId");
  await expect(reply(f)).rejects.toThrow();
  untouched();
});
it.each([{ raw_payload: source.raw_payload.replace("22222", "33333") }, { resolved_company_id: "B" },
  { message_received_at: null }, { message_received_at: "2026-12-20T08:59:59.999999Z" }, { test_flag: 0 }, { environment: "production" }, { status: "cancelled" }, { message_code: "Z05" }])(
  "validates the stored original %j", async change => {
    io.load.mockResolvedValue({ ...source, ...change });
    await expect(reply(form())).rejects.toThrow();
    untouched();
  });
it("uses the bound L2 and only prepares responses", async () => {
  await reply(form());
  expect(io.company).toHaveBeenCalledWith("actor", "A");
  expect(io.operational).toHaveBeenCalledWith("A");
  expect(io.attach).toHaveBeenCalledWith(expect.objectContaining({ companyId: "A", testRunId: "run",
    edielMessageId: "source", expectedFamily: "PRODAT", expectedCode: "Z04", stepNo: 1 }));
  expect(io.respond).toHaveBeenCalledExactlyOnceWith({ actorUserId: "actor", companyId: "A", sourceMessageId: "source",
    testCaseCode: "L2", testRunId: "run" });
  expect(io.send).not.toHaveBeenCalled();
});
const tgt = { ...run, test_case_code: "1.2.1", environment_type: "tgt_test", business_code: "Z03", approval_version: "TGT 6.0.5 / Edielportalen 4.1" };
const outbound = { ...source, direction: "outbound", status: "sent", message_code: "Z03", raw_payload: null };
function tgtForm() {
  const f = form(); f.set("testCaseCode", "1.2.1"); f.set("expectedDirection", "outbound"); f.set("expectedCode", "Z03");
  return f;
}
it.each([run, { ...tgt, environment_type: "agt_test" }, { ...tgt, role_code: "esco", test_case_code: "E3" },
  { ...tgt, setup_package: "agt_ddq_prodat_l" }])("refuses direct AGT attachment %j", async row => {
  io.runs = [row]; io.load.mockResolvedValue(outbound);
  await expect(attach(tgtForm())).rejects.toThrow();
  untouched();
});
it.each([{ parsed_payload: { agt: true } }, { validation_report: { fileEngineMode: "agt" } },
  { company_id: "B" }, { status: "draft" }])("rejects unqualified TGT attachment %j", async change => {
  io.runs = [tgt]; io.load.mockResolvedValue({ ...outbound, ...change });
  await expect(attach(tgtForm())).rejects.toThrow();
  untouched();
});
it("keeps a genuine TGT step available", async () => {
  io.runs = [tgt]; io.load.mockResolvedValue(outbound);
  await attach(tgtForm());
  expect(io.attach).toHaveBeenCalledWith({ companyId: "A", testRunId: "run", edielMessageId: "source",
    stepNo: 1, expectedCode: "Z03", expectedDirection: "outbound", expectedFamily: "PRODAT" });
  expect(io.respond).not.toHaveBeenCalled();
});
it("checks 1.2.5 outbound PRODAT step 4 independently of the earlier Z03", async () => {
  io.runs = [{ ...tgt, test_case_code: "1.2.5" }];
  io.load.mockResolvedValue({ ...outbound, message_code: "Z04" });
  const f = tgtForm();
  f.set("testCaseCode", "1.2.5"); f.set("expectedCode", "Z04");
  await expect(attach(f)).rejects.toThrow();
  untouched();
  f.set("stepNo", "4");
  await attach(f);
  expect(io.attach).toHaveBeenCalledWith(expect.objectContaining({ stepNo: 4, expectedCode: "Z04" }));
});
