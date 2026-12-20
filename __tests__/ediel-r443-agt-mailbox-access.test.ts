import { beforeEach, expect, it, vi } from "vitest";
import { getEdielAgtSupplier2026ACase } from "@/lib/ediel/testing/agtRegistry";

const io = vi.hoisted(() => ({ ack: vi.fn(), existing: vi.fn(), source: vi.fn(), attach: vi.fn(), event: vi.fn(), runs: vi.fn(), create: vi.fn(), poll: vi.fn(), runtime: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock("@/lib/admin/guards", () => ({ isPlatformAdminContext: () => false }));
vi.mock("@/lib/ediel/actionAccess", () => ({ requireEdielSendActionAccess: async () => ({ userId: "operator" }) }));
vi.mock("@/lib/tenant/scope", () => ({ getOperationalCompanyScope: async () => ({ companyId: "A" }) }));
vi.mock("@/lib/ediel/ack", () => ({ buildContrlDraft: () => ({}), buildAperakDraft: () => ({}) }));
vi.mock("@/lib/ediel/core/kernel", () => ({ createCanonicalAckMessage: io.ack }));
vi.mock("@/lib/ediel/inbound/businessAckMessages", () => ({ listBusinessAckMessagesForSource: io.existing }));
vi.mock("@/lib/ediel/db", () => ({ getEdielMessageById: io.source, attachEdielMessageToTestRun: io.attach,
  createEdielMessageEvent: io.event, listEdielTestRuns: io.runs, createEdielTestRun: io.create }));
vi.mock("@/lib/ediel/testing/agtRuntime", () => ({ getEdielAgtSupplierRuntime: io.runtime }));
vi.mock("@/lib/ediel/orchestrator", () => ({ pollAndIngestEdielMailbox: io.poll }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: {} }));
import { pollAgtMailboxForCaseAction } from "@/app/admin/ediel/agt/actions";

vi.mock("@/lib/ediel/systemTestSettings",()=>({requireEdielSystemTestRuntimeContext:async()=>({
  companyId:"A",testSuite:"AGT",actorEdielId:"11111",testPortalEdielId:"22222",
})}))
const parties={raw_payload:"UNB+UNOC:3+22222:ZZ+11111:ZZ+261220:0900+A'UNH+1+PRODAT:D:96A:UN'BGM+Z04+1'UNT+3+1'UNZ+1+A'",
  sender_ediel_id:"22222",receiver_ediel_id:"11111"}
const testCase = getEdielAgtSupplier2026ACase("L1")!;
const matching = { id: "run", company_id: "A", approval_version: testCase.approvalVersion, status: "running",
  environment: "test", environment_type: "agt_test", is_stale: false, actor_role: testCase.roleCode,
  rulebook_version: "rulebook-2026A", configuration_snapshot_id: "snapshot", configuration_hash: "hash",
  message_family: testCase.messageFamily, business_code: testCase.messageCode, message_variant: testCase.messageVariant,
  created_at: "2026-12-20T09:00:00Z",
  test_suite: testCase.suite, role_code: testCase.roleCode, test_case_code: testCase.testCaseCode };
function run() {
  const form = new FormData();
  form.set("test_case_code", "L1");
  form.set("test_run_id", "run");
  form.set("company_id", "B");
  return pollAgtMailboxForCaseAction(form);
}
beforeEach(() => {
  vi.resetAllMocks();
  io.attach.mockImplementation(link => ({ company_id: link.companyId, test_run_id: link.testRunId,
    ediel_message_id: link.edielMessageId, step_no: link.stepNo,
    expected_direction: link.expectedDirection, expected_family: link.expectedFamily }));
  io.runtime.mockResolvedValue({ prodat: {}, utilts: {} });
  io.runs.mockResolvedValue([matching]);
  io.poll.mockResolvedValue(Object.assign([], { pollResult: { debug: { configurationError: "private details" } } }));
});
it.each([{ company_id: "B" }, { id: "missing" }, { role_code: "other" }, { test_suite: "unknown" },
  { test_case_code: "other" }, { approval_version: "unknown" }, { status: "passed" }])(
  "rejects an explicit incompatible run without silently selecting another %j", async change => {
    io.runs.mockResolvedValue([{ ...matching, ...change }, { ...matching, id: "other" }]);
    await expect(run()).rejects.toThrow("AGT-körningen");
    expect(io.create).not.toHaveBeenCalled();
    expect(io.poll).not.toHaveBeenCalled();
  });
it("passes only a fixed pending signal and pins the run to the active company", async () => {
  await expect(run()).rejects.toThrow(/^\/admin\/ediel\/agt\/L1\?companyId=A&mailboxSync=pending$/);
  expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({ companyId: "A", environment: "test",
    unreadProgressScope: JSON.stringify(["agt", "A", "run", null]) }));
});
it("recovers a partial L2 draft sequence without recreating CONTRL", async () => {
  const fixture = getEdielAgtSupplier2026ACase("L2")!;
  io.runs.mockResolvedValue([{ ...matching, business_code: fixture.messageCode, test_case_code: fixture.testCaseCode }]);
  const source = { ...parties, id: "in", status: "received", created_at: "2026-12-20T09:00:01Z", company_id: "A", test_flag: 1, environment: "test", direction: "inbound",
    message_family: fixture.messageFamily, message_code: fixture.messageCode };
  io.source.mockResolvedValue(source);
  io.poll.mockResolvedValue([source]);
  const contrl = { id: "ack1", message_family: "CONTRL", status: "draft" };
  const aperak = { id: "ack2", message_family: "APERAK", status: "draft" };
  io.existing.mockResolvedValueOnce([]).mockResolvedValueOnce([contrl]);
  io.ack.mockResolvedValueOnce(contrl).mockRejectedValueOnce(new Error("draft interrupted")).mockResolvedValueOnce(aperak);
  const form = new FormData();
  form.set("test_case_code", "L2");
  form.set("test_run_id", "run");
  await expect(pollAgtMailboxForCaseAction(form)).rejects.toThrow("draft interrupted");
  expect(io.event.mock.calls.some(([ev]) => ev.payload?.createdMessageIds)).toBe(false);
  await expect(pollAgtMailboxForCaseAction(form)).rejects.toThrow("/admin/ediel/agt/L2?companyId=A");
  expect(io.ack.mock.calls.map(([arg]) => arg.ackFamily)).toEqual(["CONTRL", "APERAK", "APERAK"]);
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: "in",
    payload: expect.objectContaining({ agt: true, testRunId: "run", createdMessageIds: ["ack1", "ack2"] }) }));
});
it("restores a missing outbound link before acknowledging a completed AGT draft plan", async () => {
  io.runs.mockResolvedValue([{ ...matching, business_code: "Z04", test_case_code: "L2" }]);
  const source = { ...parties, id: "in", status: "received", created_at: "2026-12-20T09:00:01Z", company_id: "A", test_flag: 1, environment: "test", direction: "inbound",
    message_family: "PRODAT", message_code: "Z04" };
  io.source.mockResolvedValue(source);
  io.poll.mockResolvedValue([source]);
  io.existing.mockResolvedValue([{ id: "ack1", message_family: "CONTRL", status: "draft" },
    { id: "ack2", message_family: "APERAK", status: "draft" }]);
  let interrupted = true;
  let other = false;
  io.attach.mockImplementation(async link => {
    if (interrupted && link.edielMessageId === "ack2") throw new Error("link interrupted");
    return { company_id: link.companyId, test_run_id: link.testRunId, ediel_message_id: other ? "wrong" : link.edielMessageId,
      step_no: link.stepNo, expected_direction: link.expectedDirection, expected_family: link.expectedFamily };
  });
  const form = new FormData();
  form.set("test_case_code", "L2");
  form.set("test_run_id", "run");
  await expect(pollAgtMailboxForCaseAction(form)).rejects.toThrow("link interrupted");
  expect(io.event.mock.calls.some(([ev]) => ev.payload?.createdMessageIds)).toBe(false);
  interrupted = false;
  other = true;
  await expect(pollAgtMailboxForCaseAction(form)).rejects.toThrow("AGT-steget");
  expect(io.event.mock.calls.some(([ev]) => ev.payload?.createdMessageIds)).toBe(false);
  other = false;
  await expect(pollAgtMailboxForCaseAction(form)).rejects.toThrow("/admin/ediel/agt/L2?companyId=A");
  expect(io.attach).toHaveBeenCalledWith(expect.objectContaining({ companyId: "A", testRunId: "run",
    edielMessageId: "ack2", expectedDirection: "outbound", stepNo: 3 }));
  expect(io.ack).not.toHaveBeenCalled();
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: "in",
    payload: expect.objectContaining({ agt: true, testRunId: "run", createdMessageIds: ["ack1", "ack2"] }) }));
});

it.each([false,true])("skips newer foreign and malformed mailbox entries before picking an L2 original (CRLF=%s)",async crlf=>{
 const source={...parties,raw_payload:crlf ? parties.raw_payload.replaceAll("'", "'\r\n") : parties.raw_payload,
    id:"in",company_id:"A",environment:"test",test_flag:1,status:"received",direction:"inbound",
    created_at:"2026-12-20T09:00:01Z",message_family:"PRODAT",message_code:"Z04"}
 io.runs.mockResolvedValue([{...matching,business_code:"Z04",test_case_code:"L2"}])
 io.source.mockResolvedValue(source)
 io.poll.mockResolvedValue([source,{...source,id:"bad",created_at:"2026-12-20T09:00:02Z",raw_payload:"malformed"},
   {...source,id:"other",created_at:"2026-12-20T09:00:03Z",sender_ediel_id:"33333"}])
 io.existing.mockResolvedValue([])
 io.ack.mockRejectedValueOnce(new Error("matched correct original"))
 const data=new FormData()
 data.set("test_case_code","L2")
 data.set("test_run_id","run")
 await expect(pollAgtMailboxForCaseAction(data)).rejects.toThrow("matched correct original")
 // The owner and response reconciler both check the link. The real DB
 // adapter reuses a matching existing link on the second call.
 expect(io.attach.mock.calls.map(([p])=>[p.edielMessageId,p.testRunId,p.companyId]))
   .toEqual([["in","run","A"],["in","run","A"]])
})
