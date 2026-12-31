import { beforeEach, expect, it, vi } from "vitest";
import { getEdielAgtSupplier2026ACase } from "@/lib/ediel/testing/agtRegistry";

const io = vi.hoisted(() => ({
  load: vi.fn(), register: vi.fn(), runtime: vi.fn(), attach: vi.fn(), responses: vi.fn(), sync: vi.fn(),
  runs: vi.fn(), create: vi.fn(), cancel: vi.fn(), poll: vi.fn(), outbound: vi.fn(),
  links: vi.fn(), messages: vi.fn(), update: vi.fn(), event: vi.fn(), otherLinks: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(url); } }));
vi.mock("@/lib/admin/guards", () => ({ isPlatformAdminContext: () => false }));
vi.mock("@/lib/ediel/actionAccess", () => ({
  requireEdielSendActionAccess: async () => ({ userId: "operator" }),
  requireEdielWriteActionAccess: async () => ({ userId: "operator" }),
}));
vi.mock("@/lib/tenant/scope", () => ({ getOperationalCompanyScope: async () => ({ companyId: "A" }) }));
vi.mock('@/lib/ediel/testing/startTestRun', () => ({ startEdielTestRun: io.create }))
vi.mock("@/lib/ediel/db", () => ({
  getEdielMessageById: io.load, attachEdielMessageToTestRun: io.attach,
  listEdielTestRuns: io.runs, createEdielTestRun: io.create, updateEdielTestRunStatus: io.cancel,
  listEdielTestRunMessages: io.links, listEdielMessagesByIds: io.messages,
  updateEdielMessageStatus: io.update, createEdielMessageEvent: io.event,
}));
vi.mock("@/lib/ediel/testing/agtBoundRuntime", () => ({ getBoundEdielAgtSupplierRuntime: async () => ({ prodat: {}, utilts: {} }) }));
vi.mock("@/lib/ediel/testing/agtEngine", () => ({
  createEdielSupplierAgtOutboundCommand: io.outbound, createEdielSupplierAgtResponsesForInbound: io.responses,
}));
vi.mock("@/lib/ediel/orchestrator", () => ({ pollAndIngestEdielMailbox: io.poll }));
vi.mock("@/lib/supabase/tenantDb", () => ({ tenantDb: (company: string) => ({
  from: (table: string) => ({
    select: () => ({ eq: (field: string, id: string) => ({
      neq: (exclude: string, run: string) => ({ limit: () => io.otherLinks(company, table, field, id, exclude, run) }),
    }) }),
  }),
}) }));
vi.mock("@/lib/supabase/server", () => ({}));
vi.mock("@/lib/supabase/service", () => ({}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ediel/fileEngine", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ediel/fileEngine")>(), registerEdielFile: io.register,
}));
vi.mock("@/lib/ediel/systemTestSettings", () => ({ requireEdielSystemTestRuntimeContext: io.runtime }));
vi.mock("@/lib/ediel/actorTestingEngine", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ediel/actorTestingEngine")>(), syncActorTestingForMessage: io.sync,
}));
import {
  importAgtRawInboundForCaseAction as importRaw, attachAgtInboundAndCreateResponsesAction as attachExisting,
  createAgtSupplierTestRunAction as start, cleanupAgtCaseUnsentMessagesAction as cleanup,
  pollAgtMailboxForCaseAction as poll, createAgtSupplierOutboundCommandAction as send,
} from "@/app/admin/ediel/agt/actions";

const definition = getEdielAgtSupplier2026ACase("L1")!;
const active = {
  id: "current", company_id: "A", status: "running", approval_version: definition.approvalVersion,
  rulebook_version: "rulebook-2026A", environment: "test", environment_type: "agt_test",
  test_suite: definition.suite, role_code: "supplier", actor_role: "supplier", test_case_code: "L1",
  message_family: "PRODAT", business_code: "Z03", message_variant: null, is_stale: false,
  configuration_snapshot_id: "snapshot", configuration_hash: "hash", created_at: "2026-12-20T09:00:00Z",
};
const older = { ...active, id: "older", created_at: "2026-12-20T08:00:00Z" };
function form(id = "current") {
  const values = new FormData();
  values.set("company_id", "B");
  values.set("test_case_code", "L1");
  if (id) values.set("test_run_id", id);
  return values;
}
beforeEach(() => {
  vi.resetAllMocks();
  io.runs.mockResolvedValue([active, older]);
  io.sync.mockResolvedValue({ testKey: "L2", companyId: "A" });
  io.runtime.mockResolvedValue({ companyId: "A", testSuite: "AGT", actorEdielId: "11111", testPortalEdielId: "22222" });
  io.poll.mockResolvedValue([]);
  io.otherLinks.mockResolvedValue({ data: [], error: null });
});

it.each([
  { company_id: "B" }, { approval_version: "2025A" }, { approval_version: "AGT 2026A · foreign" },
  { rulebook_version: "2026A" }, { rulebook_version: null }, { environment: "production" },
  { environment_type: "tgt_test" }, { environment_type: null }, { actor_role: "esco" },
  { role_code: "esco" }, { test_suite: "UTILTS" }, { test_case_code: "L7" },
  { message_family: "UTILTS" }, { business_code: "Z09" }, { message_variant: "SCH" },
  { configuration_snapshot_id: null }, { configuration_hash: "" }, { is_stale: true }, { status: "passed" },
])("preserves unrelated or historical runs %j", async mismatch => {
  io.runs.mockResolvedValue([active, { ...older, ...mismatch }]);
  await expect(poll(form("older"))).rejects.toThrow("AGT-körningen");
  await expect(send(form("older"))).rejects.toThrow("AGT-körningen");
  await expect(cleanup(form("current"))).rejects.toThrow("/admin/ediel/agt/L1");
  expect(io.links).not.toHaveBeenCalled();
  expect(io.create).not.toHaveBeenCalled();
  expect(io.poll).not.toHaveBeenCalled();
  expect(io.outbound).not.toHaveBeenCalled();
  await start(form());
  expect(io.create).toHaveBeenCalledTimes(1);
  // The old run is ended by the database together with the new one, never in a separate write.
  expect(io.create.mock.calls[0][0].replaces.runs).toEqual([{ id: "current", status: "running", snapshotId: "snapshot" }]);
  expect(io.cancel).not.toHaveBeenCalled();
});
it.each(["", "missing", "older"])("rejects stale or missing cleanup selection %s before mutations", async id => {
  await expect(cleanup(form(id))).rejects.toThrow("AGT-körningen");
  expect(io.links).not.toHaveBeenCalled();
  expect(io.cancel).not.toHaveBeenCalled();
});
it("never falls back to an older active run after completion", async () => {
  io.runs.mockResolvedValue([{ ...active, status: "passed" }, older]);
  await expect(poll(form("older"))).rejects.toThrow("AGT-körningen");
  expect(io.poll).not.toHaveBeenCalled();
});
it("selects only the latest qualifying run for automatic import", async () => {
  io.runs.mockResolvedValue([{ ...active, id: "legacy", rulebook_version: "2026A" }, active]);
  await expect(poll(form(""))).rejects.toThrow("/admin/ediel/agt/L1");
  expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({
    companyId: "A", unreadProgressScope: JSON.stringify(["agt", "A", "current", null]),
  }));
});
it("does not choose between indistinguishable generations", async () => {
  io.runs.mockResolvedValue([active, { ...older, created_at: active.created_at }]);
  await expect(poll(form(""))).rejects.toThrow("AGT-körningen");
  expect(io.poll).not.toHaveBeenCalled();
});
it("only cancels exclusive outbound test drafts of older eligible runs", async () => {
  const draft = { id: "ok", company_id: "A", environment: "test", test_flag: 1, direction: "outbound", status: "draft" };
  const rows = [draft, { ...draft, id: "prod", environment: "production" }, { ...draft, id: "shared" },
    { ...draft, id: "off", test_flag: 0 }, { ...draft, id: "wrong", company_id: "B" },
    { ...draft, id: "sent", status: "sent" }, { ...draft, id: "in", direction: "inbound" }];
  io.links.mockResolvedValue(rows.map(row => ({ company_id: "A", test_run_id: "older", ediel_message_id: row.id })));
  io.messages.mockResolvedValue(rows);
  io.otherLinks.mockImplementation((company, table, field, id, exclude, run) => {
    expect([company, table, field, exclude, run]).toEqual(["A", "ediel_test_run_messages", "ediel_message_id", "test_run_id", "older"]);
    return { data: id === "shared" ? [{ test_run_id: "current" }] : [], error: null };
  });
  await expect(cleanup(form())).rejects.toThrow("/admin/ediel/agt/L1");
  expect(io.links.mock.calls).toEqual([[{ companyId: "A", testRunId: "older" }]]);
  expect(io.update.mock.calls.map(([arg]) => arg.edielMessageId)).toEqual(["ok"]);
  expect(io.update.mock.calls[0][0].agtCancellation).toEqual({ companyId: "A", expectedStatus: "draft" });
  expect(io.cancel.mock.calls[0][0].agtCancellation).toEqual({ snapshotId: "snapshot", expectedStatus: "running" });
  expect(io.event).toHaveBeenCalledTimes(1);
  expect(io.cancel.mock.calls.map(([arg]) => arg.testRunId)).toEqual(["older"]);
});

it("distinguishes starts one PostgreSQL microsecond apart when keeping the newest run", async () => {
  io.runs.mockResolvedValue([
    { ...active, created_at: "2026-12-20T09:00:00.123457+00:00" },
    { ...older, created_at: "2026-12-20T10:00:00.123456+01:00" },
  ]);
  io.links.mockResolvedValue([]);
  io.messages.mockResolvedValue([]);
  await expect(cleanup(form("older"))).rejects.toThrow("AGT-körningen");
  expect(io.cancel).not.toHaveBeenCalled();
  await expect(cleanup(form("current"))).rejects.toThrow("/admin/ediel/agt/L1");
  expect(io.links.mock.calls).toEqual([[{ companyId: "A", testRunId: "older" }]]);
  expect(io.cancel.mock.calls.map(([arg]) => arg.testRunId)).toEqual(["older"]);
});

const original = "UNB+UNOC:3+22222:ZZ+11111:ZZ+261220:0900+A'UNH+1+PRODAT:D:96A:UN'BGM+Z04+1'UNT+3+1'UNZ+1+A'";
const parties = { message_received_at: "2026-12-20T10:00:00.000000+01:00", raw_payload: original, sender_ediel_id: "22222", receiver_ediel_id: "11111" };
it.each(["manual import", "existing inbound", "stored CRLF"])(
  "pins actor sync to the same validated L2 run on %s",
  async mode => {
    const current = { ...active, id: "admin-L2", test_case_code: "L2", business_code: "Z04" };
    const other = { ...current, id: "actor-L2", approval_version: "AGT 2026A · L2",
      created_at: "2026-12-20T09:01:00Z" };
    io.runs.mockResolvedValue([other, current]);
    const source = {
      id: "source", company_id: "A", direction: "inbound", status: "received", environment: "test",
      ...parties, raw_payload: mode==="stored CRLF" ? original.replaceAll("'", "'\r\n") : original,
      test_flag: 1, message_family: "PRODAT", message_code: "Z04", created_at: "2026-12-20T09:02:00Z",
    };
    io.load.mockResolvedValue(source);
    io.register.mockResolvedValue({ id: source.id });
    io.responses.mockResolvedValue([]);
    io.attach.mockResolvedValue({
      company_id: "A", test_run_id: current.id, ediel_message_id: source.id, step_no: 1,
      expected_direction: "inbound", expected_family: "PRODAT", expected_code: "Z04",
    });
    const data = form(current.id);
    data.set("test_case_code", "L2");
    const manual = mode === "manual import";
    if (manual) data.set("raw_payload", original);
    else data.set("source_message_id", source.id);
    await expect(manual ? importRaw(data) : attachExisting(data)).rejects.toThrow("/admin/ediel/agt/L2?companyId=A");
    expect(io.register).toHaveBeenCalledTimes(manual ? 1 : 0);
    if (manual) {
      expect(io.runtime).toHaveBeenCalledWith({ companyId: "A", testSuite: "AGT",
        actorRole: "supplier", messageFamily: "PRODAT", setupPackage: "agt_ddq_prodat_l", environmentType: "agt_test" });
      expect(io.register).toHaveBeenCalledWith(expect.objectContaining({
        companyId: "A", ownActorEdielId: "11111", testPortalEdielId: "22222",
      }));
    }
    expect(io.create).not.toHaveBeenCalled();
    expect(io.load).toHaveBeenCalledWith(source.id, { companyId: "A" });
    expect(io.attach).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      companyId: "A", testRunId: current.id, edielMessageId: source.id,
    }));
    expect(io.responses).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      companyId: "A", testRunId: current.id, sourceMessageId: source.id,
    }));
    expect(io.sync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      explicitTestCaseCode: "L2", explicitTestRunId: current.id, edielMessage: source, autoRespond: false, autoSend: false,
    }));
  },
);

it.each([
  { message_received_at: "2026-12-20T09:59:59.999999+01:00", created_at: "2026-12-20T09:01:00Z" },
  { message_received_at: null }, { message_received_at: "2027-02-29T10:00:00Z" },
  { created_at: "2027-02-29T10:00:00Z" },
  { created_at: "2026-12-20T08:59:59.999999Z" }, { status: "cancelled" },
  { environment: "production" }, { test_flag: 0 }, { company_id: "B" },
  { sender_ediel_id: "33333" }, { receiver_ediel_id: "33333" }, { direction: "outbound" },
  { raw_payload: original.replace("22222", "33333") }, { raw_payload: original.replace("Z04", "Z05") },
  { id: "another" }, { raw_payload: null }, { resolved_company_id: "B" },
])("rejects a stale or unrelated original before manual linkage %j", async change => {
  io.runs.mockResolvedValue([{ ...active, test_case_code: "L2", business_code: "Z04" }]);
  io.load.mockResolvedValue({
    id: "source", company_id: "A", direction: "inbound", status: "received", environment: "test",
    ...parties, test_flag: 1, message_family: "PRODAT", message_code: "Z04", created_at: active.created_at, ...change,
  });
  const data = form();
  data.set("test_case_code", "L2");
  data.set("source_message_id", "source");
  await expect(attachExisting(data)).rejects.toThrow("matchar inte");
  expect(io.attach).not.toHaveBeenCalled();
  expect(io.responses).not.toHaveBeenCalled();
  expect(io.sync).not.toHaveBeenCalled();
});

it.each(["manual","stored"].flatMap(mode =>
  ["throw", "missing", "company", "case", "audit"].map(failure => ({ mode, failure }))
))("audits $mode sync failure ($failure) against the original company",async ({mode, failure})=>{
  const current={...active,test_case_code:"L2",business_code:"Z04"}
  io.runs.mockResolvedValue([current])
  const source={...parties,id:"source",company_id:"A",environment:"test",direction:"inbound",
    test_flag:1,status:"received",message_family:"PRODAT",message_code:"Z04",created_at:current.created_at}
  io.load.mockResolvedValue(source)
  io.register.mockResolvedValue({id:source.id})
  io.responses.mockResolvedValue([])
  io.attach.mockResolvedValue({company_id:"A",test_run_id:current.id,ediel_message_id:source.id,step_no:1,
    expected_direction:"inbound",expected_family:"PRODAT",expected_code:"Z04"})
  if (failure === "throw") io.sync.mockRejectedValue(new Error("internal details"))
  else if (failure === "company") io.sync.mockResolvedValue({companyId:"B",testKey:"L2"})
  else if (failure === "case") io.sync.mockResolvedValue({companyId:"A",testKey:"L1"})
  else io.sync.mockResolvedValue(null)
  if (failure === "audit") io.event.mockImplementation(async event => {
    if (event.eventStatus === "warning") throw Error("audit failed")
  })
  const data=form(current.id)
  data.set("test_case_code","L2")
  data.set("raw_payload",original)
  data.set("source_message_id",source.id)
  await expect(mode==="manual"?importRaw(data):attachExisting(data)).rejects.toThrow(
    failure === "audit" ? "Kopplingen är sparad men synkningen och varningsloggen misslyckades." : "AGT-kopplingen är sparad men synkningen uteblev."
  )
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({eventCompanyId:"A",edielMessageId:source.id,
    eventStatus:"warning",payload:expect.objectContaining({testRunId:current.id})}))
  expect(JSON.stringify(io.event.mock.calls)).not.toContain("internal details")
})

it.each([
  ["UL1", "S03", "agt_ddq_utilts_s03", "agt_ddq_utilts_s02"],
  ["UL4", "S02", "agt_ddq_utilts_s02", "agt_ddq_utilts_s03"],
])("requires the exact package before reusing or cancelling %s", async (code, business, expected, swapped) => {
  const current = { ...active, test_suite: "UTILTS", message_family: "UTILTS", test_case_code: code,
    business_code: business, setup_package: expected };
  const previous = { ...current, id: older.id, created_at: older.created_at };
  const selection = (id: string) => {
    const data = form(id);
    data.set("test_case_code", code);
    return data;
  };

  for (const setup_package of [null, "UTILTS", swapped]) {
    io.runs.mockResolvedValue([{ ...current, setup_package }, previous]);
    for (const id of ["current", "older", ""]) {
      await expect(poll(selection(id))).rejects.toThrow("AGT-körningen");
    }
    await expect(attachExisting(selection("current"))).rejects.toThrow("AGT-körningen");
  }
  expect(io.create).not.toHaveBeenCalled();
  expect(io.poll).not.toHaveBeenCalled();
  expect(io.attach).not.toHaveBeenCalled();
  expect(io.responses).not.toHaveBeenCalled();

  io.runs.mockResolvedValue([current, { ...previous, setup_package: swapped }]);
  await expect(poll(selection(""))).rejects.toThrow(`/admin/ediel/agt/${code}`);
  expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({
    unreadProgressScope: JSON.stringify(["agt", "A", "current", null]),
  }));
  await expect(cleanup(selection("current"))).rejects.toThrow(`/admin/ediel/agt/${code}`);
  expect(io.links).not.toHaveBeenCalled();
  await start(selection("current"));
  // The old run is ended by the database together with the new one, never in a separate write.
  expect(io.create.mock.calls[0][0].replaces.runs).toEqual([{ id: "current", status: "running", snapshotId: "snapshot" }]);
  expect(io.cancel).not.toHaveBeenCalled();
  expect(io.create).toHaveBeenCalledTimes(1);
});
