import { beforeEach, expect, it, vi } from "vitest";
const io = vi.hoisted(() => ({ register: vi.fn(), load: vi.fn(), sync: vi.fn(), runtime: vi.fn(), event: vi.fn(), attach: vi.fn(), autopilot: vi.fn() }));
vi.mock("@/lib/ediel/testing/tgtAutopilot", () => ({
  autoAttachImportedMessageToActiveTgtRun: io.attach, runTgtAutopilotForRun: io.autopilot,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ediel/actionAccess", () => ({ requireEdielWriteActionAccess: async () => ({ userId: "operator" }) }));
vi.mock("@/lib/admin/guards", () => ({ isPlatformAdminContext: () => false }));
vi.mock("@/lib/tenant/scope", () => ({ getOperationalCompanyScope: async () => ({ companyId: "A" }) }));
vi.mock("@/lib/tenant/governance", () => ({ requireCompanyOperationalForWrites: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ediel/db", () => ({ getEdielMessageById: io.load, createEdielMessageEvent: io.event }));
vi.mock("@/lib/ediel/actorTestingEngine", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ediel/actorTestingEngine")>(), syncActorTestingForMessage: io.sync,
}));
vi.mock("@/lib/ediel/systemTestSettings", () => ({ requireEdielSystemTestRuntimeContext: io.runtime }));
vi.mock("@/lib/ediel/fileEngine", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ediel/fileEngine")>(), registerEdielFile: io.register,
}));

import { registerEdielFileAction as register } from "@/app/admin/ediel/actions.part-2";

const raw = "UNB+UNOC:3+22222:ZZ+11111:ZZ+261220:0900+A'UNH+1+UTILTS:D:96A:UN'BGM+E66+1'QTY+1:15:804'UNT+4+1'UNZ+1+A'";
const source = { id: "message", company_id: "A", environment: "test", test_flag: 1, status: "received",
  direction: "inbound", message_family: "UTILTS", message_code: "E66", raw_payload: raw,
  sender_ediel_id: "22222", receiver_ediel_id: "11111" };
function form(changes: Record<string, string> = {}) {
  const values = new FormData();
  for (const [k,v] of Object.entries({ companyId: "B", mode: "agt", direction: "inbound",
    testRunId: "run", rawPayload: raw, ...changes })) values.set(k, v);
  return values;
}
beforeEach(() => {
  vi.resetAllMocks();
  io.runtime.mockResolvedValue({ companyId: "A", testSuite: "AGT", actorEdielId: "11111", testPortalEdielId: "22222" });
  io.register.mockResolvedValue({ id: "message" });
  io.load.mockResolvedValue(source);
  io.sync.mockResolvedValue({ companyId: "A", testKey: "UL2" });
});
it("selects the supplier E66 package for an unambiguous inbound and binds the test run without sending", async () => {
  await register(form());
  expect(io.runtime).toHaveBeenCalledExactlyOnceWith({ companyId: "A", testSuite: "AGT", actorRole: "supplier",
    messageFamily: "UTILTS", setupPackage: "agt_ddq_utilts_e66", environmentType: "agt_test" });
  expect(io.register).toHaveBeenCalledWith(expect.objectContaining({ companyId: "A", direction: "inbound",
    ownActorEdielId: "11111", testPortalEdielId: "22222" }));
  expect(io.sync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ edielMessage: source, explicitTestRunId: "run",
    explicitTestCaseCode: "UL2", autoRespond: true, autoSend: false }));
  expect(io.event).not.toHaveBeenCalled();
  expect(io.attach).not.toHaveBeenCalled();
  expect(io.autopilot).not.toHaveBeenCalled();
});
it.each(["production_dry_run", "internal_test"])("never attaches %s to a test run", async mode => {
  await register(form({ mode, agtTestCaseCode: "UL2" }));
  expect(io.register).toHaveBeenCalledWith(expect.objectContaining({ mode, companyId: "A" }));
  expect(io.runtime).not.toHaveBeenCalled();
  expect(io.attach).not.toHaveBeenCalled();
  expect(io.autopilot).not.toHaveBeenCalled();
  expect(io.sync).not.toHaveBeenCalled();
});
it("routes TGT exclusively to the active scoped TGT run", async () => {
  io.runtime.mockResolvedValue({ companyId: "A", testSuite: "TGT" });
  io.attach.mockResolvedValue({ testRunId: "active-tgt" });
  await register(form({ mode: "tgt", agtTestCaseCode: "UL2" }));
  expect(io.runtime).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: "A", testSuite: "TGT" }));
  expect(io.attach).toHaveBeenCalledExactlyOnceWith({ companyId: "A", edielMessage: source });
  expect(io.autopilot).toHaveBeenCalledExactlyOnceWith({ actorUserId: "operator", companyId: "A", testRunId: "active-tgt" });
  expect(io.sync).not.toHaveBeenCalled();
});
it("blocks AGT sync when the persisted original is missing", async () => {
  io.load.mockResolvedValue(null);
  await expect(register(form())).rejects.toThrow("matchar inte importen");
  expect(io.sync).not.toHaveBeenCalled();
});
it.each(["UL3", "L2", "unknown"])("rejects selected case %s before persistence", async agtTestCaseCode => {
  await expect(register(form({ agtTestCaseCode }))).rejects.toThrow();
  expect(io.register).not.toHaveBeenCalled();
  expect(io.sync).not.toHaveBeenCalled();
});
it.each([{ id: "other" }, { direction: "outbound" }, { company_id: "B" }, { status: "cancelled" },
  { raw_payload: raw.replace("E66+1", "E66+2") }, { receiver_ediel_id: "22222" },
  { resolved_company_id: "B" }, { tenant_resolution_status: "ambiguous" }, { test_flag: 0 }])(
  "does not sync substituted evidence %j", async change => {
    io.load.mockResolvedValue({ ...source, ...change });
    await expect(register(form())).rejects.toThrow();
    expect(io.sync).not.toHaveBeenCalled();
  });
it.each([null, { companyId: "B", testKey: "UL2" }, { companyId: "A", testKey: "UL3" }])(
  "warns on the original if AGT sync does not confirm the requested scope %j", async result => {
  io.sync.mockResolvedValue(result);
  await expect(register(form())).rejects.toThrow("synk");
  expect(io.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    eventCompanyId: "A", edielMessageId: "message", eventType: "manual_note", eventStatus: "warning",
  }));
});
it.each([["S02","UL4","agt_ddq_utilts_s02"], ["S03","UL1","agt_ddq_utilts_s03"], ["E31","UL6","agt_ddq_utilts_e31"]])(
  "selects the exact %s package", async (code, key, setupPackage) => {
    const rawPayload = raw.replace("E66", code);
    io.load.mockResolvedValue({ ...source, message_code: code, raw_payload: rawPayload });
    io.sync.mockResolvedValue({ companyId: "A", testKey: key });
    await register(form({ rawPayload }));
    expect(io.runtime).toHaveBeenCalledWith(expect.objectContaining({ setupPackage, messageFamily: "UTILTS" }));
    expect(io.sync).toHaveBeenCalledWith(expect.objectContaining({ explicitTestCaseCode: key, autoSend: false }));
  });
it("retains a legitimate outbound import without applying an inbound response", async () => {
  const rawPayload = raw.replace("22222:ZZ+11111", "11111:ZZ+22222").replace("UTILTS", "PRODAT").replace("E66", "Z03");
  io.load.mockResolvedValue({ ...source, raw_payload: rawPayload, direction: "outbound", status: "prepared",
    sender_ediel_id: "11111", receiver_ediel_id: "22222", message_family: "PRODAT", message_code: "Z03" });
  await register(form({ direction: "outbound", rawPayload }));
  expect(io.runtime).toHaveBeenCalledWith(expect.objectContaining({ setupPackage: "agt_ddq_prodat_l" }));
  expect(io.register).toHaveBeenCalledWith(expect.objectContaining({ direction: "outbound" }));
  expect(io.sync).not.toHaveBeenCalled();
});
it("does not start TGT autopilot without an eligible attachment", async () => {
  io.runtime.mockResolvedValue({ companyId: "A", testSuite: "TGT" });
  io.attach.mockResolvedValue(null);
  await register(form({ mode: "tgt" }));
  expect(io.attach).toHaveBeenCalledOnce();
  expect(io.autopilot).not.toHaveBeenCalled();
  expect(io.sync).not.toHaveBeenCalled();
});
it.each([true,false])("returns a safe AGT error even on audit failure %s", async auditFails => {
  io.sync.mockRejectedValueOnce(Error("private sync details"));
  if (auditFails) io.event.mockRejectedValueOnce(Error("private audit details"));
  await expect(register(form())).rejects.toMatchObject({ message: auditFails
    ? "Filen är sparad men synkningen och varningsloggen misslyckades."
    : "Filen är sparad men kunde inte synkas. Kontrollera vald AGT-körning." });
  expect(io.event).toHaveBeenCalledOnce();
  expect(JSON.stringify(io.event.mock.calls)).not.toContain("private");
});
