import { beforeEach, expect, it, vi } from "vitest";
import { attachEdielMessageToTestRun, updateEdielMessageStatus } from "@/lib/ediel/db";

const from = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/service", () => ({ supabaseService: { from } }));

const baseline = { id: "m", company_id: "A", environment: "test", test_flag: 1, direction: "outbound" };
const cancel = (expectedStatus: "draft" | "prepared" | "queued") =>
  updateEdielMessageStatus({
    actorUserId: "admin", edielMessageId: "m", status: "cancelled",
    agtCancellation: { companyId: "A", expectedStatus },
  });

let stored: Record<string, unknown>;
const events: Record<string, unknown>[] = [];
const reads: Record<string, unknown>[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  events.length = 0;
  reads.length = 0;
  from.mockImplementation((table: string) => {
    if (table === "ediel_message_events") {
      return {
        insert(row: Record<string, unknown>) {
          events.push(row);
          return { select: () => ({ single: () => ({ data: row, error: null }) }) };
        },
      };
    }
    expect(table).toBe("ediel_messages");
    const filters: Record<string, unknown> = {};
    let change: Record<string, unknown> | null = null;
    const matches = () => Object.entries(filters).every(([key, value]) => stored[key] === value);
    return {
      update(patch: Record<string, unknown>) { change = patch; return this; },
      eq(key: string, value: unknown) { filters[key] = value; return this; },
      select() { return this; },
      maybeSingle() {
        reads.push(filters);
        return { data: matches() ? stored : null, error: null };
      },
      single() {
        if (!matches()) return { data: null, error: new Error("row_changed") };
        stored = { ...stored, ...change };
        return { data: stored, error: null };
      },
    };
  });
});

it.each([{ id: "other" }, { company_id: "B" }, { environment: "production" }, { test_flag: 0 },
  { direction: "inbound" }, { status: "queued" }, { status: "dispatching" }, { status: "provider_accepted" },
  { status: "sent" }])("preserves TGT evidence if the row changed after reading the draft %j", async change => {
  const prior = { ...baseline, status: "draft", ...change };
  stored = prior;
  await expect(cancel("draft")).rejects.toThrow("row_changed");
  expect(stored).toEqual(prior);
  expect(reads).toEqual([]);
  expect(events).toEqual([]);
});
it.each(["draft", "prepared", "queued"] as const)("cancels a still-matching TGT %s and scopes event lookup", async status => {
  stored = { ...baseline, status };
  await expect(cancel(status)).resolves.toMatchObject({ ...baseline, status: "cancelled", processing_status: "cancelled" });
  expect(reads).toEqual([{ id: "m", company_id: "A" }]);
  expect(events).toEqual([expect.objectContaining({
    company_id: "A", ediel_message_id: "m", event_type: "cancelled", created_by: "admin",
  })]);
});

it.each(["message", "run"])("cannot attach test evidence after %s cancellation", async target => {
  from.mockImplementation((table: string) => {
    const run = table === "ediel_test_runs";
    const row = run
      ? { id: "run", company_id: "A", status: target === "run" ? "cancelled" : "running" }
      : { ...baseline, status: target === "message" ? "cancelled" : "draft" };
    const q = {
      eq: () => q,
      select: (cols: string) => ({
        ...q, eq: () => ({ eq: () => ({ maybeSingle: () => ({
          data: cols.split(",").includes("status") ? row : { ...row, status: undefined }, error: null,
        }) }) }),
      }),
    };
    return q;
  });
  await expect(attachEdielMessageToTestRun({
    companyId: "A", testRunId: "run", edielMessageId: "m", stepNo: 1,
  })).rejects.toThrow("cancelled_test_evidence");
  expect(from.mock.calls.map(([name]) => name)).toEqual(["ediel_test_runs", "ediel_messages"]);
});
