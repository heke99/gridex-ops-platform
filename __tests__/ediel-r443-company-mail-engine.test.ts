import { beforeEach, expect, it, vi } from "vitest";

const port = vi.hoisted(() => ({
  events: vi.fn(), links: vi.fn(), actor: vi.fn(), boxes: vi.fn(), poll: vi.fn(), queue: vi.fn(), list: vi.fn(), ids: vi.fn(),
  from: vi.fn(), original: vi.fn(), profile: vi.fn(), diagnostic: vi.fn(), jobs: vi.fn(),
}));
vi.mock("@/lib/ediel/services/authorization", () => ({ assertEdielTenantActor: port.actor }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: { from: port.from } }));
vi.mock("@/lib/ediel/db", () => ({
  listEdielMessageEvents: port.events, listEdielTestRunMessages: port.links, listEdielMessagesByIds: port.list, getEdielMessageById: port.original,
  getEdielRouteProfileByCommunicationRouteId: port.profile,
}));
vi.mock("@/lib/inbound-mail/edielMailboxPoller.part-1", async original => ({
  ...await original<typeof import("@/lib/inbound-mail/edielMailboxPoller.part-1")>(),
  listConfiguredEdielMailboxes: port.boxes,
}));
vi.mock("@/lib/inbound-mail/edielMailboxPoller.part-2", async original => ({
  ...await original<typeof import("@/lib/inbound-mail/edielMailboxPoller.part-2")>(),
  processQueuedInboundProcessingJobs: port.queue, pollEdielMailbox: port.poll,
  listEdielMessageIdsForInboundEmails: port.ids, ensureDiagnosticEdielMessagesForInboundEmails: port.diagnostic,
  logInboundPollRun: async () => undefined, listSplitPartEdielMessageIds: async () => [],
}));
vi.mock("@/lib/inbound-mail/inboundOverdueMonitor", () => ({ createInboundOverdueTasks: port.jobs }));
vi.mock("@/lib/ediel/brpLoss", () => ({ watchBrpLossDeadlines: port.jobs }));
vi.mock("@/lib/customer-contracts/terminationGridNotice", () => ({ watchGridTerminationNotices: port.jobs }));
vi.mock("@/lib/customer-operations/automation", () => ({ processCustomerOperationJobs: port.jobs }));

import { pollAndIngestEdielMailbox } from "@/lib/ediel/flows/inboundProcessing";
import { runInboundEdielMailEngine } from "@/lib/inbound-mail/edielMailboxPoller";

const box = { id: "shared", is_active: true, company_id: null, is_shared_platform_mailbox: true, environment: "test" };
const input = { actorUserId: "user", companyId: "A", sharedOnly: true, environment: "test" as const };
const good = { id: "one", company_id: "A", inbound_email_message_id: "old", environment: "test",
  direction: "inbound", test_flag: 1, tenant_resolution_status: "tenant_resolved" };
const batch = { outcome: "complete", errors: [], mailboxId: box.id, environment: box.environment,
  inboundEmailMessageIds: ["fresh"], dedupedInboundEmailMessageIds: ["old", "foreign"], fetched: 3, deduped: 2, stored: 1 };
beforeEach(() => {
  vi.resetAllMocks();
  port.boxes.mockResolvedValue([box]);
  port.links.mockResolvedValue([]);
  port.poll.mockResolvedValue(batch);
  port.queue.mockResolvedValue({ processed: 0, failed: 0 });
  port.jobs.mockResolvedValue(null);
  port.ids.mockResolvedValue(["one", "two"]);
  port.diagnostic.mockResolvedValue([]);
  port.list.mockResolvedValue([good, { ...good, id: "two", company_id: "B" }]);
  const query = { select: () => query, or: () => query, in: () => query, eq: () => query,
    then: (resolve: (v: unknown) => void) => resolve({ data: [
      { id: "old", company_id: null, environment: "test", mailbox_id: box.id },
      { id: "foreign", company_id: "B", environment: "test", mailbox_id: box.id },
      { id: "fresh", company_id: null, environment: "test", mailbox_id: "other" },
    ], error: null }) };
  port.from.mockReturnValue(query);
});

it("limits manual pickup to validated originals and leaves global effects for the platform", async () => {
  const result = await pollAndIngestEdielMailbox({ ...input, createDiagnosticMessagesForUnresolved: true });
  expect(port.queue).not.toHaveBeenCalled();
  expect(port.jobs).not.toHaveBeenCalled();
  expect(port.diagnostic).not.toHaveBeenCalled();
  expect(port.original).not.toHaveBeenCalled();
  expect(port.poll).toHaveBeenCalledWith(expect.objectContaining({
    actorUserId: null, markSeen: false, forceLock: false, trackUids: false,
  }));
  expect(port.ids).toHaveBeenCalledWith(["old"]);
  expect(port.list).toHaveBeenCalledWith(["one", "two"], { companyId: "A" });
  expect([...result]).toEqual([good]);
  expect(result.pollResult).toEqual({ debug: { configurationError: null, errorsByMailbox: [] } });
});
it.each([{ company_id: null }, { direction: "outbound" }, { environment: "production" },
  { tenant_resolution_status: null }, { test_flag: 0 }, { resolved_company_id: "B" }, { tenant_resolution_status: "tenant_unresolved" },
  { inbound_email_message_id: "foreign" }, { id: "unknown" }, { status: "cancelled" },
])("rejects stale or unassigned re-read %j", async change => {
  port.list.mockResolvedValue([{ ...good, ...change }]);
  expect(await pollAndIngestEdielMailbox(input)).toHaveLength(0);
  expect(port.original).not.toHaveBeenCalled();
});
it.each([{ environment: "production" }, { company_id: "B" }, { is_active: false }])("rejects wrong mailbox %j", async change => {
  port.boxes.mockResolvedValue([{ ...box, ...change }]);
  await expect(pollAndIngestEdielMailbox(input)).rejects.toThrow();
  expect(port.poll).not.toHaveBeenCalled();
  expect(port.queue).not.toHaveBeenCalled();
});
it("does not turn a blank company into a global poll", async () => {
  await expect(pollAndIngestEdielMailbox({ ...input, companyId: " " })).rejects.toThrow();
  expect(port.boxes).not.toHaveBeenCalled();
});
it("does not fall back to another mailbox when the selected route is absent", async () => {
  port.profile.mockResolvedValue(null);
  await expect(pollAndIngestEdielMailbox({ ...input, communicationRouteId: "missing" })).rejects.toThrow();
  expect(port.boxes).not.toHaveBeenCalled();
});
it("redacts partial results, mailbox and other tenant errors", async () => {
  port.poll.mockResolvedValue({ ...batch, outcome: "partial", errors: ["sensitive"] });
  const result = await pollAndIngestEdielMailbox(input);
  expect(result.pollResult.debug.configurationError).toBeTruthy();
  expect(JSON.stringify(result.pollResult)).not.toMatch(/sensitive|foreign|shared|fresh/);
});
it("keeps the platform worker responsible for the queue and monitors", async () => {
  port.ids.mockResolvedValue([]);
  await runInboundEdielMailEngine({ environment: "test", force: true });
  expect(port.queue).toHaveBeenCalledTimes(1);
  expect(port.jobs).toHaveBeenCalled();
});
it("checks actual membership and permission before mailbox selection", async () => {
  port.actor.mockRejectedValue(new Error("not permitted"));
  await expect(pollAndIngestEdielMailbox(input)).rejects.toThrow("not permitted");
  expect(port.boxes).not.toHaveBeenCalled();
  expect(port.poll).not.toHaveBeenCalled();
});
it("never authorizes live mail through a test permission", async () => {
  port.boxes.mockResolvedValue([{ ...box, environment: "production" }]);
  port.poll.mockResolvedValue({ ...batch, environment: "production" });
  expect(await pollAndIngestEdielMailbox({ ...input, environment: "production" })).toHaveLength(0);
  expect(port.actor).toHaveBeenCalledWith({ companyId: "A", actorUserId: "user", permission: "communication.write" });
});
it.each([true, false])("filters originals before reading both pickup paths, shared=%s", async sharedOnly => {
  const request = { ...input, sharedOnly, continueUnreadRun: true, unreadProgressScope: JSON.stringify(["agt", "A", "run-A", null]) };
  port.boxes.mockResolvedValue([sharedOnly ? box : { ...box, company_id: "A", is_shared_platform_mailbox: false }]);
  const originals = [
    { id: "foreign", company_id: "B", imap_uid: 1 },
    { id: "fresh", company_id: null, imap_uid: 2 },
    { id: "old", company_id: "A", imap_uid: 3 },
  ].map(row => ({ ...row, mailbox_id: box.id, environment: "test", imap_account_scope: "account", imap_folder: "INBOX", imap_uid_validity: 4 }));
  const reads: string[][] = [];
  port.from.mockImplementation(() => {
    let rows = originals;
    return {
      select() { return this; },
      in() { return this; },
      eq(column: string, value: string) {
        if (column === "company_id") rows = rows.filter(row => row.company_id === value);
        return this;
      },
      or(filter: string) {
        expect(filter).toBe('company_id.is.null,company_id.eq."A"');
        rows = rows.filter(row => row.company_id == null || row.company_id === "A");
        return this;
      },
      then(resolve: (result: unknown) => void) {
        reads.push(rows.map(row => row.id));
        resolve({ data: rows, error: null });
      },
    };
  });
  const expected = sharedOnly ? ["fresh", "old"] : ["old"];
  expect([...(await pollAndIngestEdielMailbox({ ...input, sharedOnly }))]).toEqual([good]);
  expect(reads).toEqual([expected]);
  let pending: number[] = [];
  port.poll.mockImplementation(async options => {
    pending = await options.resolveManualUids({ accountScope: "account", folder: "INBOX", validity: 4, uids: [1, 2, 3] });
    return batch;
  });
  expect([...(await pollAndIngestEdielMailbox(request))]).toEqual([good]);
  expect(reads).toEqual([expected, expected]);
  // An absent row never proves attachment. A later visible UID must still progress.
  expect(pending).toEqual([1, 2, 3]);
  port.links.mockResolvedValue([{ company_id: "A", test_run_id: "run-A", ediel_message_id: "one", expected_direction: "inbound" }]);
  expect(await pollAndIngestEdielMailbox(request)).toHaveLength(0);
  expect(pending).toEqual([1, 2]);
  expect(port.ids).toHaveBeenLastCalledWith(expected);
});

it.each([true, false])("keeps the transport scope on a failed original read without retrying more broadly, shared=%s", async sharedOnly => {
  port.boxes.mockResolvedValue([sharedOnly ? box : { ...box, company_id: "A", is_shared_platform_mailbox: false }]);
  const filters: unknown[][] = [];
  port.from.mockImplementation(() => ({
    select() { return this; },
    eq(column: string, value: unknown) { filters.push(["eq", column, value]); return this; },
    or(expression: string) { filters.push(["or", expression]); return this; },
    in(column: string, values: unknown[]) { filters.push(["in", column, values]); return this; },
    then(resolve: (result: unknown) => void) { resolve({ data: null, error: { message: "private" } }); },
  }));
  const common = [
    sharedOnly ? ["or", 'company_id.is.null,company_id.eq."A"'] : ["eq", "company_id", "A"],
    ["eq", "environment", "test"], ["eq", "mailbox_id", box.id],
  ];
  await expect(pollAndIngestEdielMailbox({ ...input, sharedOnly })).rejects.toThrow("Kunde inte verifiera brevlådans original.");
  expect(filters).toEqual([...common, ["in", "id", ["fresh", "old", "foreign"]]]);
  filters.length = 0;
  port.poll.mockImplementation(async options => {
    await options.resolveManualUids({ accountScope: "account", folder: "INBOX", validity: 4, uids: [3] });
    return batch;
  });
  await expect(pollAndIngestEdielMailbox({ ...input, sharedOnly, continueUnreadRun: true,
    unreadProgressScope: JSON.stringify(["agt", "A", "run-A", null]) })).rejects.toThrow("Kunde inte verifiera väntande original.");
  expect(filters).toEqual([...common, ["eq", "imap_account_scope", "account"], ["eq", "imap_folder", "INBOX"],
    ["eq", "imap_uid_validity", 4], ["in", "imap_uid", [3]]]);
  expect(port.from.mock.calls).toEqual([["inbound_email_messages"], ["inbound_email_messages"]]);
  expect(port.ids).not.toHaveBeenCalled();
  expect(port.list).not.toHaveBeenCalled();
});

it("retires an original only after durable attachment for this run after the platform assigns it between two polls", async () => {
  const request = { ...input, continueUnreadRun: true, unreadProgressScope: JSON.stringify(["agt", "A", "run-A", null]) };
  let uids = [1];
  const query = { select: () => query, or: () => query, in: () => query, eq: () => query,
    then: (resolve: (v: unknown) => void) => resolve({ data: [
      { id: "old", company_id: null, environment: "test", mailbox_id: box.id, imap_uid: 1,
        imap_account_scope: "account", imap_folder: "INBOX", imap_uid_validity: 4 },
    ], error: null }) };
  port.from.mockReturnValue(query);
  port.poll.mockImplementation(async options => {
    if (uids.length) uids = await options.resolveManualUids({ accountScope: "account", folder: "INBOX", validity: 4, uids });
    return { ...batch, inboundEmailMessageIds: [], dedupedInboundEmailMessageIds: [] };
  });
  port.list.mockResolvedValueOnce([]);
  const first = await pollAndIngestEdielMailbox(request);
  expect(first).toHaveLength(0);
  expect(first.pollResult.debug.configurationError).toBeTruthy();
  expect(uids).toEqual([1]);
  expect([...(await pollAndIngestEdielMailbox(request))]).toEqual([good]);
  // A return is not proof of durable attachment. Recover after a failed
  // attachment, and ignore links from another run or company.
  expect(uids).toEqual([1]);
  const link = { company_id: "A", test_run_id: "run-A", ediel_message_id: "one", expected_direction: "inbound" };
  port.links.mockResolvedValue([{ ...link, company_id: "B" }, { ...link, test_run_id: "other" }]);
  expect([...(await pollAndIngestEdielMailbox(request))]).toEqual([good]);
  port.links.mockResolvedValue([link]);
  const source = { ...good, message_family: "PRODAT", message_code: "Z04" };
  port.list.mockResolvedValue([source]);
  // The link alone does not mean that the draft sequence completed.
  const event = { company_id: "A", ediel_message_id: source.id, event_type: "manual_note",
    event_status: "success", payload: { agt: true, testRunId: "run-A", createdMessageIds: ["ack-1", "ack-2"] } };
  port.events.mockResolvedValue([{ ...event, company_id: "B" }, { ...event, ediel_message_id: "other" },
    { ...event, payload: { ...event.payload, testRunId: "another" } },
    { ...event, payload: { ...event.payload, createdMessageIds: [] } }]);
  expect([...(await pollAndIngestEdielMailbox(request))]).toEqual([source]);
  expect(uids).toEqual([1]);
  port.events.mockResolvedValue([event]);
  expect(await pollAndIngestEdielMailbox(request)).toHaveLength(0);
  expect(port.links).toHaveBeenLastCalledWith({ companyId: "A", testRunId: "run-A" });
  expect(uids).toEqual([]);
  expect(await pollAndIngestEdielMailbox(request)).toHaveLength(0);
  expect(port.queue).not.toHaveBeenCalled();
});
