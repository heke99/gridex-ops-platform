import { beforeEach, expect, it, vi } from "vitest";
import { getEdielAgtSupplier2026ACase } from "@/lib/ediel/testing/agtRegistry";

const io = vi.hoisted(() => ({ runs: vi.fn(), create: vi.fn(), poll: vi.fn(), runtime: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock("@/lib/admin/guards", () => ({ isPlatformAdminContext: () => false }));
vi.mock("@/lib/ediel/actionAccess", () => ({ requireEdielSendActionAccess: async () => ({ userId: "operator" }) }));
vi.mock("@/lib/tenant/scope", () => ({ getOperationalCompanyScope: async () => ({ companyId: "A" }) }));
vi.mock("@/lib/ediel/db", () => ({ listEdielTestRuns: io.runs, createEdielTestRun: io.create }));
vi.mock("@/lib/ediel/testing/agtRuntime", () => ({ getEdielAgtSupplierRuntime: io.runtime }));
vi.mock("@/lib/ediel/orchestrator", () => ({ pollAndIngestEdielMailbox: io.poll }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: {} }));
import { pollAgtMailboxForCaseAction } from "@/app/admin/ediel/agt/actions";

const testCase = getEdielAgtSupplier2026ACase("L1")!;
const matching = { id: "run", company_id: "A", approval_version: testCase.approvalVersion, status: "running",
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
