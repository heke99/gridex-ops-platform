import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const io = vi.hoisted(() => ({
  guard: vi.fn(), from: vi.fn(), run: vi.fn(), message: vi.fn(), links: vi.fn(), event: vi.fn(),
  current: {} as Record<string, unknown>, deletes: [] as { table: string; filters: Record<string, string> }[],
  audit: vi.fn(), rpc: vi.fn(), readMessage: vi.fn(),
}));
vi.mock("@/lib/admin/guards", () => ({ requirePlatformAdminActionAccess: io.guard }));
vi.mock("@/lib/ediel/db", () => ({ updateEdielTestRunStatus: io.run, updateEdielMessageStatus: io.message,
  createEdielMessageEvent: io.event, getEdielMessageById: io.readMessage }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: { from: io.from, rpc: io.rpc } }));

import { deleteSystemTestRunAction, deleteSystemTestArtifactAction, softDeleteSystemTestMessageAction,
  unlinkSystemTestMessageAction } from "@/app/admin/ediel/system-tests/actions.part-2";

const run = { id: "run", company_id: "A", test_suite: "PRODAT", role_code: "supplier", test_case_code: "1.2.1",
  environment_type: "tgt_test", environment: "test", status: "running" };
const message = { id: "msg", company_id: "A", direction: "outbound", environment: "test", test_flag: 1, status: "draft" };
const form = () => {
  const f = new FormData();
  for (const [k,v] of Object.entries({ testRunId: "run", companyId: "B", edielMessageId: "msg", linkId: "link",
    testCaseCode: "1.2.1", artifactId: "artifact" })) f.set(k,v);
  return f;
};
beforeEach(() => {
  vi.clearAllMocks();
  io.current = { ...run };
  io.deletes = [];
  io.guard.mockResolvedValue({ userId: "admin" });
  io.readMessage.mockResolvedValue(message);
  io.links.mockReturnValue([{ id: "observed", test_run_id: "run" }]);
  io.audit.mockResolvedValue({ error: null });
  io.rpc.mockResolvedValue({ data: {}, error: null });
  io.from.mockImplementation((table: string) => {
    const filters: Record<string, string> = {};
    let deleting = false;
    const q = {
      select: () => q, limit: () => q,
      eq(column: string, value: string) { filters[column] = value; return q; },
      delete() { deleting = true; io.deletes.push({ table, filters }); return q; },
      insert: io.audit,
      maybeSingle: async () => ({ data: io.current, error: null }),
      then(resolve: (result: unknown) => void) {
        resolve({ data: deleting ? [{ id: "removed" }] : io.links(), error: null });
      },
    };
    return q;
  });
});
function untouched() {
  expect(io.deletes).toEqual([]);
  for (const effect of [io.run, io.message, io.event, io.audit, io.rpc]) expect(effect).not.toHaveBeenCalled();
}
it.each([deleteSystemTestRunAction, deleteSystemTestArtifactAction, unlinkSystemTestMessageAction,
  softDeleteSystemTestMessageAction])("stops %s before the first effect even with a submitted TGT code", async action => {
  io.current = { ...run, test_case_code: "L1", environment_type: "agt_test", status: "passed" };
  await expect(action(form())).rejects.toThrow("TGT");
  expect(io.guard).toHaveBeenCalledOnce();
  untouched();
});
it.each([{ environment_type: "agt_test" }, { environment: "production" }, { test_case_code: "L7" },
  { role_code: "esco", test_suite: "UTILTS", test_case_code: "UE1" }, { setup_package: "agt_ddq_prodat_l" },
  { test_suite: "UTILTS", test_case_code: "UL4" }])("uses persisted run evidence %j", async change => {
  io.current = { ...run, ...change };
  await expect(deleteSystemTestRunAction(form())).rejects.toThrow("TGT");
  untouched();
});
it("does not allow a TGT link to cancel another run's evidence", async () => {
  io.links.mockReturnValue([{ test_run_id: "run" }, { test_run_id: "another" }]);
  await expect(softDeleteSystemTestMessageAction(form())).rejects.toThrow();
  untouched();
});
it.each([{ company_id: "B" }, { direction: "inbound" }, { environment: "production" }, { test_flag: 0 },
  { status: "dispatching" }, { status: "sent" }, { status: "provider_accepted" }, { status: "received" },
  { status: "acknowledged" }, { status: "cancelled" }, { status: "failed" }, { parsed_payload: { agt: true } }, { validation_report: { fileEngineMode: "agt" } }])(
  "does not cancel unrelated or AGT-marked messages %j", async change => {
    io.readMessage.mockResolvedValue({ ...message, ...change });
    await expect(softDeleteSystemTestMessageAction(form())).rejects.toThrow();
    untouched();
  });
it.each(["running", "draft", "cancelled"])("ends and clears a %s TGT run in one database call", async status => {
  io.current = { ...run, status, completed_at: status === "cancelled" ? "2026-12-01T10:00:00Z" : null };
  await deleteSystemTestRunAction(form());
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith("canonical_cancel_and_clear_system_test_run", expect.objectContaining({
    p_company_id: "A", p_test_run_id: "run", p_actor_user_id: "admin", p_test_case_code: "1.2.1" }));
  expect(io.deletes).toEqual([]);
  for (const separate of [io.run, io.audit]) expect(separate).not.toHaveBeenCalled();
});
it("reports a refused cleanup", async () => {
  io.rpc.mockResolvedValueOnce({ data: null, error: { message: "system_test_run_has_evidence" } });
  await expect(deleteSystemTestRunAction(form())).rejects.toThrow("bevis");
});
it.each([deleteSystemTestArtifactAction, unlinkSystemTestMessageAction, softDeleteSystemTestMessageAction])(
  "keeps an ended run closed for the other maintenance actions", async action => {
    io.current = { ...run, status: "cancelled" };
    await expect(action(form())).rejects.toThrow("TGT");
    untouched();
  });
it("binds individual artifacts to the verified run as well as company", async () => {
  await deleteSystemTestArtifactAction(form());
  expect(io.deletes).toEqual([{ table: "ediel_test_artifacts", filters: { company_id: "A", test_run_id: "run", id: "artifact" } }]);
});
it("unlinks just the selected TGT row", async () => {
  await unlinkSystemTestMessageAction(form());
  expect(io.deletes).toEqual([{ table: "ediel_test_run_messages", filters: {
    company_id: "A", test_run_id: "run", ediel_message_id: "msg", id: "link",
  } }]);
  expect(io.message).not.toHaveBeenCalled();
});
it.each(["draft", "prepared", "queued"])("cancels the exclusively linked TGT %s before unlinking it", async status => {
  io.readMessage.mockResolvedValue({ ...message, status });
  io.message.mockImplementationOnce(async () => {
    expect(io.deletes).toEqual([]);
    return { ...message, status: "cancelled" };
  });
  await softDeleteSystemTestMessageAction(form());
  expect(io.readMessage).toHaveBeenCalledWith("msg", { companyId: "A" });
  expect(io.deletes).toEqual([{ table: "ediel_test_run_messages", filters: {
    company_id: "A", test_run_id: "run", ediel_message_id: "msg", id: "observed",
  } }]);
  expect(io.message).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    edielMessageId: "msg", status: "cancelled", agtCancellation: { companyId: "A", expectedStatus: status },
  }));
});

it("keeps the original TGT link if the message changed before cancellation", async () => {
  io.message.mockRejectedValueOnce(new Error("row_changed"));
  await expect(softDeleteSystemTestMessageAction(form())).rejects.toThrow("row_changed");
  expect(io.message).toHaveBeenCalledOnce();
  expect(io.deletes).toEqual([]);
  expect(io.event).not.toHaveBeenCalled();
  expect(io.audit).not.toHaveBeenCalled();
});
it.each([
  [deleteSystemTestArtifactAction, "delete_artifact", false],
  [unlinkSystemTestMessageAction, "unlink_message", true],
  [softDeleteSystemTestMessageAction, "soft_delete_message", true],
] as const)("audits %s against the stored tenant even with a foreign submitted company", async (action, name, linked) => {
  await action(form());
  expect(io.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    company_id: "A", actor_user_id: "admin", entity_id: "run", action: "ediel.system_test." + name,
  }));
  if (linked) {
    expect(io.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      eventCompanyId: "A", edielMessageId: "msg", actorUserId: "admin",
    }));
  } else expect(io.event).not.toHaveBeenCalled();
});

it.each(["passed","failed","completed"])("preserves %s run history",async status=>{
  io.current={...run,status}
  await expect(deleteSystemTestRunAction(form())).rejects.toThrow()
  untouched()
})
it("does not hide a missing audit column", async()=>{
  io.audit.mockResolvedValueOnce({error:{code:"42703"}})
  await expect(unlinkSystemTestMessageAction(form())).rejects.toMatchObject({code:"42703"})
})

it("cannot cancel a TGT link with no persisted identity", async () => {
  io.links.mockReturnValue([{ test_run_id: "run" }]);
  await expect(softDeleteSystemTestMessageAction(form())).rejects.toThrow();
  untouched();
});
