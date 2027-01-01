// inbound-review: C
// inbound-review: D
// inbound-review: E
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isDeepStrictEqual } from 'node:util';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  item: {} as Row,
  events: [] as Row[],
  marks: [] as Row[],
  portal: [] as Row[],
  portalFail: false,
  itemWrites: 0,
  // Simulates a concurrent writer that commits right after our read.
  beforeFirstUpdate: null as null | (() => void),
  // Runs once just before the portal mirror is written (API-195).
  beforeMirror: null as null | (() => Promise<void>),
  mirrorResults: [] as string[],
  claims: [] as Array<{ name: string; args: Row }>,
}));

function itemsBuilder() {
  const filters: Array<[string, string, unknown]> = [];
  let patch: Row | null = null;
  const matches = () =>
    filters.every(([op, k, v]) =>
      op === 'in' ? Array.isArray(v) && v.includes(db.item[k])
      : k === 'response_payload->automatic_purchase_reconciliation->>invoice_guid'
        ? ((db.item.response_payload as Row)?.automatic_purchase_reconciliation as Row)?.invoice_guid === v
      : k === 'status_payload' && typeof v === 'string'
      ? isDeepStrictEqual(db.item[k], JSON.parse(v))
      : (op === "is" ? (db.item[k] ?? null) === v : db.item[k] === v));
  const run = () => {
    if (patch) {
      if (db.beforeFirstUpdate) {
        const hook = db.beforeFirstUpdate;
        db.beforeFirstUpdate = null;
        hook();
      }
      if (!matches()) return { data: null, error: null };
      db.item = { ...db.item, ...patch };
      db.itemWrites += 1;
      return { data: { id: db.item.id }, error: null };
    }
    return { data: matches() ? { ...db.item } : null, error: null };
  };
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.update = (p: Row) => {
    patch = p;
    return b;
  };
  b.eq = (k: string, v: unknown) => {
    filters.push(["eq", k, v]);
    return b;
  };
  b.in = (k: string, values: unknown[]) => {
    filters.push(['in', k, values])
    return b
  }
  b.is = (k: string, v: unknown) => {
    filters.push(["is", k, v]);
    return b;
  };
  b.maybeSingle = async () => run();
  return b;
}

function eventsBuilder() {
  let patch: Row | null = null;
  const b: Record<string, unknown> = {};
  b.update = (p: Row) => {
    patch = p;
    return b;
  };
  b.eq = () => b;
  b.select = () => b;
  b.maybeSingle = async () => {
    db.marks.push(patch ?? {});
    return { data: { id: "e" }, error: null };
  };
  return b;
}

function portalBuilder() {
  let row: Row | null = null;
  const b: Record<string, unknown> = {};
  b.upsert = (r: Row) => {
    row = r;
    return b;
  };
  b.select = () => b;
  b.maybeSingle = async () => {
    if (db.portalFail) return { data: null, error: new Error("portal down") };
    db.portal.push(row ?? {});
    return { data: { id: "p" }, error: null };
  };
  return b;
}

vi.mock("@/lib/supabase/service", () => ({
  supabaseService: {
    from: (table: string) =>
      table === "invoice_export_items" ? itemsBuilder() : table === "invoice_provider_events" ? eventsBuilder() : portalBuilder(),
    rpc: async (name: string, args: Row) => {
      if (name !== "gridex_mirror_invoice_provider_portal_status") {
        db.claims.push({ name, args });
        return { data: db.events.splice(0), error: null };
      }
      if (db.beforeMirror) {
        const hook = db.beforeMirror;
        db.beforeMirror = null;
        await hook();
      }
      if (db.portalFail) return { data: null, error: new Error("portal down") };
      // Mirrors the SQL guard: only the event that last changed the export item may write the portal copy.
      const last = (db.item.status_payload as Row | undefined)?.last_provider_event_id;
      if (args.p_company_id !== db.item.company_id || args.p_export_item_id !== db.item.id) {
        return { data: null, error: new Error("invoice_export_item_not_found") };
      }
      if (last !== args.p_provider_event_id) {
        db.mirrorResults.push("superseded");
        return { data: "superseded", error: null };
      }
      db.mirrorResults.push("applied");
      db.portal.push({ ...(args.p_row as Row) });
      return { data: "applied", error: null };
    },
  },
}));
vi.mock("@/lib/platform/schemaReadiness", () => ({ assertPlatformSchemaReady: async () => undefined }));
const emitted = vi.hoisted(() => ({ keys: [] as string[], failNext: 0 }));
vi.mock("@/lib/events/domainEvents", () => ({
  emitDomainEvent: async (input: { idempotencyKey: string }) => {
    if (emitted.failNext > 0) {
      emitted.failNext -= 1;
      throw new Error("domain event store down");
    }
    emitted.keys.push(input.idempotencyKey);
  },
}));

import {
  isAllowedProviderTransition,
  parseProviderTimestamp,
  processPendingInvoiceProviderEvents,
  retryReviewableInvoiceProviderEvents,
  reprocessInvoiceProviderEventsForOperator,
  PROVIDER_EVENT_MAX_ATTEMPTS,
} from "@/lib/billing/providerEventProcessor";

const COMPANY = "c-1";
function event(id: string, type: string, payload: Row = {}): Row {
  return {
    id,
    company_id: COMPANY,
    matched_invoice_export_item_id: "item-1",
    provider: "capway",
    environment: "test",
    provider_invoice_guid: "guid-1",
    event_type: type,
    payload,
    received_at: "2026-10-01T08:00:00.000Z",
  };
}
async function run(...events: Row[]) {
  db.events = events;
  return processPendingInvoiceProviderEvents({ companyId: COMPANY });
}

beforeEach(() => {
  db.item = {
    id: "item-1",
    company_id: COMPANY,
    provider: "capway",
    environment: "test",
    provider_invoice_guid: "guid-1",
    provider_status: null,
    status: "sent",
    status_payload: {},
    customer_id: "cust-1",
    customer_contract_id: "cc-1",
  };
  db.marks = [];
  db.portal = [];
  db.portalFail = false;
  db.itemWrites = 0;
  db.beforeFirstUpdate = null;
  db.beforeMirror = null;
  db.mirrorResults = [];
  db.claims = [];
  emitted.keys = [];
  emitted.failNext = 0;
});

it('rereads a same-state concurrent operator receipt before merging the signed event', async () => {
  db.item.provider_status = 'disputed';
  db.beforeFirstUpdate = () => {
    db.item = { ...db.item, status_payload: { dispute: { receipt: 'new-operator-receipt' } } };
  };
  await run(event('same-state-event', 'invoice.disputed'));
  expect(db.item.status_payload).toMatchObject({ dispute: { receipt: 'new-operator-receipt' }, last_provider_event_id: 'same-state-event' });
  expect(db.itemWrites).toBe(1);
});

describe("D: explicit provider-state transition table", () => {
  it("allows disputed -> paid after dispute resolution", async () => {
    db.item.provider_status = "disputed";
    await run(event("e1", "invoice.paid"));
    expect(db.item.provider_status).toBe("paid");
  });

  it("allows overdue -> partially_paid", async () => {
    db.item.provider_status = "overdue";
    await run(event("e1", "invoice.partially_paid"));
    expect(db.item.provider_status).toBe("partially_paid");
  });

  it("never regresses paid to overdue and keeps credited/cancelled terminal", () => {
    expect(isAllowedProviderTransition("paid", "overdue")).toBe(false);
    expect(isAllowedProviderTransition("paid", "unpaid")).toBe(false);
    expect(isAllowedProviderTransition("paid", "credited")).toBe(true);
    expect(isAllowedProviderTransition("credited", "paid")).toBe(false);
    expect(isAllowedProviderTransition("cancelled", "paid")).toBe(false);
    expect(isAllowedProviderTransition("collection", "overdue")).toBe(false);
  });

  it("ignores an event whose provider timestamp is older than the last applied one", async () => {
    db.item.provider_status = "unpaid";
    db.item.status_payload = { last_provider_event_occurred_at: "2026-10-05T10:00:00Z" };
    const result = await run(event("e1", "invoice.overdue", { occurred_at: "2026-10-04T10:00:00Z" }));
    expect(result.results[0].reason).toBe("stale_provider_state_ignored");
    expect(db.item.provider_status).toBe("unpaid");
  });

  it.each([
    ["2026-10-05T10:00:00.000000900Z", "2026-10-05T12:00:00.000000100+02:00", "2026-10-05T10:00:00.000Z"],
    ["2026-10-05T12:00:00.420000900", "2026-10-05T10:00:00.419999999Z", "2026-10-05T10:00:00.000Z"],
  ])("preserves event ordering and the existing timestamp representation for %s", async (newer, older, timestamp) => {
    await run(event("newer", "invoice.unpaid", { occurred_at: newer }));

    const result = await run(event("older", "invoice.overdue", { occurred_at: older }));

    expect(result.results[0].reason).toBe("stale_provider_state_ignored");
    expect(db.item.provider_status).toBe("unpaid");
    expect(db.item.status_payload).toMatchObject({
      last_provider_event_id: "newer",
      last_provider_event_occurred_at: timestamp,
    });
    expect(db.itemWrites).toBe(1);
    expect(db.portal).toHaveLength(1);
  });

  it("keeps allowed transitions for an equal instant expressed with a different offset", async () => {
    await run(event("first", "invoice.unpaid", { occurred_at: "2026-10-05T10:00:00.900Z" }));
    const result = await run(event("tie", "invoice.overdue", { occurred_at: "2026-10-05T12:00:00.900000000+0200" }));

    expect(result.processed).toBe(1);
    expect(result.results[0].reason).toBeUndefined();
    expect(db.item.provider_status).toBe("overdue");
  });

  it("still uses the timestamp on a historical row without a precise clock", async () => {
    db.item.provider_status = "unpaid";
    db.item.status_payload = { last_provider_event_occurred_at: "2026-10-05T10:00:00.001Z" };

    const result = await run(event("legacy-older", "invoice.overdue", { occurred_at: "2026-10-05T10:00:00.000999999Z" }));

    expect(result.results[0].reason).toBe("stale_provider_state_ignored");
    expect(db.itemWrites).toBe(0);
  });
});

describe("C: concurrent paid/overdue cannot regress paid", () => {
  it("re-reads and re-evaluates when the row changed after the read", async () => {
    db.item.provider_status = "unpaid";
    db.beforeFirstUpdate = () => {
      db.item = { ...db.item, provider_status: "paid" };
    };
    const result = await run(event("e-overdue", "invoice.overdue"));
    expect(db.item.provider_status).toBe("paid");
    expect(result.results[0].reason).toBe("stale_provider_state_ignored");
  });
});

describe("E: paid_at validated before any write; retries complete", () => {
  it("parses offset ISO as-is and offset-less values as Europe/Stockholm local time", () => {
    expect(parseProviderTimestamp("2026-10-05T12:00:00+02:00")).toBe("2026-10-05T10:00:00.000Z");
    expect(parseProviderTimestamp("2026-10-05T12:00:00")).toBe("2026-10-05T10:00:00.000Z");
    expect(parseProviderTimestamp("2026-01-15 12:00")).toBe("2026-01-15T11:00:00.000Z");
    expect(parseProviderTimestamp("2026-10-05")).toBe("2026-10-04T22:00:00.000Z");
    expect(parseProviderTimestamp("05/10/2026")).toBeNull();
    expect(parseProviderTimestamp("2026-02-30T10:00:00Z")).toBeNull();
    expect(parseProviderTimestamp("2026-03-29T02:30:00")).toBeNull(); // DST gap
  });

  it("sends an unparsable paid_at to review without writing anything", async () => {
    db.item.provider_status = "unpaid";
    const result = await run(event("e1", "invoice.paid", { paid_at: "not-a-date" }));
    expect(result.results[0].reason).toBe("invalid_paid_at");
    expect(db.itemWrites).toBe(0);
    expect(db.portal).toEqual([]);
    expect(db.item.provider_status).toBe("unpaid");
  });

  it("stores the Stockholm-interpreted paid_at in the portal mirror", async () => {
    await run(event("e1", "invoice.paid", { paid_at: "2026-10-05T12:00:00" }));
    expect(db.portal[0].paid_at).toBe("2026-10-05T10:00:00.000Z");
  });

  it("completes the portal mirror on retry after a mirror failure", async () => {
    db.item.provider_status = "unpaid";
    db.portalFail = true;
    const payload = { paid_at: "2026-10-05T10:00:00.123456Z", occurred_at: "2026-10-05T10:00:00.123456Z" };
    const first = await run(event("e1", "invoice.paid", payload));
    expect(first.failed).toBe(1);
    expect(db.item.provider_status).toBe("paid");
    db.portalFail = false;
    db.events = [event("e1", "invoice.paid", payload)];
    const retry = await retryReviewableInvoiceProviderEvents({ companyId: COMPANY });
    expect(retry.processed).toBe(1);
    expect(db.portal).toHaveLength(1);
    expect(db.portal[0].status).toBe("paid");
    expect(db.portal[0].paid_at).toBe("2026-10-05T10:00:00.123Z");
  });
});

// API-196: the inbound event is only acknowledged after its follow-up domain
// events are durable, so a publish failure leaves it retryable.
describe("API-196: follow-up events before acknowledgement", () => {
  it("leaves the event failed and retryable when follow-up publication fails, then completes on retry", async () => {
    db.item.provider_status = "unpaid";
    emitted.failNext = 1;
    const payload = { paid_at: "2026-10-05T10:00:00Z", occurred_at: "2026-10-05T10:00:00Z" };
    const first = await run(event("e1", "invoice.paid", payload));
    expect(first.failed).toBe(1);
    expect(db.marks.map((mark) => mark.status)).toEqual(["failed"]);
    expect(emitted.keys).toEqual([]);

    db.events = [event("e1", "invoice.paid", payload)];
    const retry = await retryReviewableInvoiceProviderEvents({ companyId: COMPANY });
    expect(retry.processed).toBe(1);
    expect(db.marks.map((mark) => mark.status)).toEqual(["failed", "processed"]);
    expect(emitted.keys).toEqual([
      "invoice-provider-state:c-1:e1",
      "invoice-public-state:c-1:e1:invoice.paid",
    ]);
    expect(db.item.provider_status).toBe("paid");
    expect(db.portal.at(-1)?.status).toBe("paid");
  });
});

// API-195: the portal copy is written under the same ordering guard as the
// export item, so a delayed older event cannot overwrite a newer paid status.
describe("API-195: portal mirror follows the export item version", () => {
  it("a delayed overdue mirror is superseded by a newer paid event", async () => {
    db.item.provider_status = "unpaid";
    db.beforeMirror = async () => {
      // The newer paid event runs to completion while the older overdue is paused before its mirror.
      db.events = [event("newer-paid", "invoice.paid", { occurred_at: "2026-10-05T11:00:00Z", paid_at: "2026-10-05T11:00:00Z" })];
      await processPendingInvoiceProviderEvents({ companyId: COMPANY });
    };
    const older = await run(event("older-overdue", "invoice.overdue", { occurred_at: "2026-10-05T10:00:00Z" }));
    expect(older.processed).toBe(1);
    expect(db.item.provider_status).toBe("paid");
    expect(db.mirrorResults).toEqual(["applied", "superseded"]);
    expect(db.portal.map((row) => row.status)).toEqual(["paid"]);
  });

  it("sends the tenant and export item identity to the guarded mirror", async () => {
    await run(event("e1", "invoice.unpaid"));
    expect(db.mirrorResults).toEqual(["applied"]);
    expect(db.portal[0]).toMatchObject({ company_id: COMPANY, invoice_export_item_id: "item-1", status: "sent" });
  });
});

// API-198: automatic retry and the operator's explicit reprocess use separate claim paths;
// a failure on the last allowed attempt becomes a visible review case, not another retry.
describe("API-198: retry backoff, attempt cap and operator reprocess", () => {
  it("cron retry uses the scheduled claim for needs_review and failed", async () => {
    await retryReviewableInvoiceProviderEvents({ companyId: COMPANY, limit: 50 });
    expect(db.claims).toEqual([{ name: "gridex_claim_invoice_provider_events",
      args: expect.objectContaining({ p_company_id: COMPANY, p_statuses: ["needs_review", "failed"], p_limit: 50, p_max_age_days: 30 }) }]);
  });

  it("operator reprocess uses its own tenant-scoped claim that skips the wait", async () => {
    db.item.provider_status = "unpaid";
    db.events = [event("e1", "invoice.paid", { paid_at: "2026-10-05T10:00:00Z", occurred_at: "2026-10-05T10:00:00Z" })];
    const result = await reprocessInvoiceProviderEventsForOperator({ companyId: COMPANY, limit: 100 });
    expect(result.processed).toBe(1);
    expect(db.claims).toEqual([{ name: "gridex_claim_invoice_provider_events_for_operator_v1",
      args: expect.objectContaining({ p_company_id: COMPANY, p_limit: 100 }) }]);
    await expect(reprocessInvoiceProviderEventsForOperator({ companyId: "" })).rejects.toThrow();
  });

  it("marks a failure on the last allowed attempt as needs_review with retry_exhausted", async () => {
    db.item.provider_status = "unpaid";
    emitted.failNext = 2;
    const payload = { paid_at: "2026-10-05T10:00:00Z", occurred_at: "2026-10-05T10:00:00Z" };
    db.events = [{ ...event("e1", "invoice.paid", payload), attempt_count: PROVIDER_EVENT_MAX_ATTEMPTS - 1 }];
    await retryReviewableInvoiceProviderEvents({ companyId: COMPANY });
    db.events = [{ ...event("e1", "invoice.paid", payload), attempt_count: PROVIDER_EVENT_MAX_ATTEMPTS }];
    await retryReviewableInvoiceProviderEvents({ companyId: COMPANY });
    expect(db.marks.map((mark) => mark.status)).toEqual(["failed", "needs_review"]);
    expect(String(db.marks[1].failure_reason)).toMatch(/^retry_exhausted: /);
    expect(PROVIDER_EVENT_MAX_ATTEMPTS).toBe(8);
  });
});

it.each([-1, 1.25, 2_147_483_649])('Capway invalid status flags never project payment (%s)', async flags => {
  db.item.provider_status = 'unpaid'
  const response = await run(event('synthetic-flags-observation', 'invoice.status_changed', { status: flags }))
  expect(response.results).toEqual([expect.objectContaining({ outcome: 'needs_review', reason: 'unknown_provider_state' })])
  expect(db.item.provider_status).toBe('unpaid')
  expect(db.itemWrites).toBe(0)
  expect(db.portal).toEqual([])
})

it.each(['0x1', '1.00000000000000001', '1,00000000000000001', '1e0', '0b1', '-1e-999'])(
  'text status diagnostic retains the original format before interpreting a flag (%s)',
  async status => {
    db.item.provider_status = 'unpaid'
    const response = await run(event('synthetic-text-flag', 'invoice.status_changed', { status }))
    expect(response.results).toEqual([expect.objectContaining({ outcome: 'needs_review', reason: 'unknown_provider_state' })])
    expect(db.item.provider_status).toBe('unpaid')
    expect(db.itemWrites).toBe(0)
    expect(db.portal).toEqual([])
  },
)

it.each(['1', ' 001 ', 'paid', 'invoice.paid'])('preserves a supported payment state %s', async status => {
  db.item.provider_status = 'unpaid'
  await run(event('synthetic-valid-payment', 'invoice.status_changed', { status }))
  expect(db.item.provider_status).toBe('paid')
  expect(db.portal[0]).toMatchObject({ status: 'paid' })
})

it.each([
  ['0001', 1, 'signed_event_bound_to_automatic_purchase_checkpoint'],
  ['1.00000000000000001', 1, 'unknown_provider_state'],
  ['0001', 2, 'no_matching_export_item'],
])('keeps an unpublished purchase under review for flag %s and attempt %i', async (status, attempt, reason) => {
  const checkpoint = {
    invoice_export_item_id: 'item-1', company_id: COMPANY, export_run_id: 'run-1',
    provider: 'capway_aptic', environment: 'test', invoice_guid: 'guid-1',
    provider_idempotency_key: 'invoice:c-1:item-1', attempt_no: attempt,
    financing_mode: 'factoring_with_recourse',
  }
  Object.assign(db.item, {
    status: 'pending', provider_status: 'unpaid', provider: 'capway_aptic',
    export_run_id: 'run-1', provider_invoice_guid: null, provider_invoice_id: null, attempt_count: 1,
    response_payload: {
      create_invoice: { invoiceGuids: ['guid-1'] },
      automatic_purchase_reconciliation: checkpoint,
    },
  })
  const before = structuredClone(db.item)
  const result = await run({ ...event('held', 'invoice.status_changed', { status }), provider: 'capway_aptic' })
  expect(result.results).toEqual([expect.objectContaining({ outcome: 'needs_review', reason })])
  expect(db.item).toEqual(before)
  expect(db.itemWrites).toBe(0)
  expect(db.portal).toEqual([])
  expect(emitted.keys).toEqual([])
})

describe("avslutad tvist, utebliven betalhändelse och betaltid", () => {
  it.each(["invoice.paid", "invoice.unpaid"])("exportposten lämnar tvistläget vid %s (PROD-192)", async (type) => {
    Object.assign(db.item, { provider_status: "disputed", status: "disputed" });
    await run(event("e1", type));
    expect(db.item.status).toBe("sent");
    // Andra lägen ändras inte av samma händelse.
    Object.assign(db.item, { provider_status: "unpaid", status: "needs_review" });
    await run(event("e2", type));
    expect(db.item.status).toBe("needs_review");
  });

  it("invoice.paid skickas även när en tvist hann före omförsöket, men inte för en händelse som aldrig gällt (PROD-193)", async () => {
    emitted.failNext = 1;
    await run(event("paid-1", "invoice.paid", { occurred_at: "2026-10-05T10:00:00Z" }));
    await run(event("dispute-1", "invoice.disputed", { occurred_at: "2026-10-06T10:00:00Z" }));
    emitted.keys = [];
    await run(event("paid-1", "invoice.paid", { occurred_at: "2026-10-05T10:00:00Z" }));
    expect(emitted.keys).toContain(`invoice-public-state:${COMPANY}:paid-1:invoice.paid`);
    expect(db.item.provider_status).toBe("disputed");
    emitted.keys = [];
    await run(event("paid-old", "invoice.paid", { occurred_at: "2026-10-04T10:00:00Z" }));
    expect(emitted.keys).toEqual([]);
  });

  it("betaltiden är händelsens egen tid före mottagningen, och källan sparas (PROD-194)", async () => {
    await run(event("p1", "invoice.paid", { occurred_at: "2026-09-30T20:00:00Z" }));
    expect(db.portal.at(-1)?.paid_at).toBe("2026-09-30T20:00:00.000Z");
    expect(db.item.status_payload).toMatchObject({ paid_at_source: "event_time" });
    await run(event("p2", "invoice.paid", { occurred_at: "2026-10-01T20:00:00Z", paid_at: "2026-09-29T10:00:00Z" }));
    expect(db.portal.at(-1)?.paid_at).toBe("2026-09-29T10:00:00.000Z");
    await run(event("p3", "invoice.paid"));
    expect(db.portal.at(-1)?.paid_at).toBe("2026-10-01T08:00:00.000Z");
    expect(db.item.status_payload).toMatchObject({ paid_at_source: "received_at" });
  });

  it("tvistens svar tar bort den obekräftade begäran, men andra händelser rör den inte (PROD-120)", async () => {
    const request = { id: "begäran" };
    Object.assign(db.item, { provider_status: "unpaid", status: "sent", status_payload: { dispute_request: request } });
    await run(event("o1", "invoice.overdue"));
    expect(db.item.status_payload).toMatchObject({ dispute_request: request });
    await run(event("d1", "invoice.disputed"));
    expect(db.item.status_payload).not.toHaveProperty("dispute_request");
    Object.assign(db.item.status_payload as object, { dispute_request: request });
    await run(event("u1", "invoice.unpaid"));
    expect(db.item.status_payload).not.toHaveProperty("dispute_request");
  });

  it.each(["invoice.overdue", "invoice.reminder_sent", "invoice.collection"])("%s under pågående tvist tar inte bort tvisten", async (type) => {
    Object.assign(db.item, { provider_status: "disputed", status: "disputed" });
    const result = await run(event("under-tvist", type));
    expect(result.results).toEqual([expect.objectContaining({ outcome: "processed", reason: "stale_provider_state_ignored" })]);
    expect(db.item).toMatchObject({ provider_status: "disputed", status: "disputed" });
    expect(db.portal).toEqual([]);
  });

  it("en delbetalning under pågående tvist sparas i kvittot en gång, och tvisten är kvar", async () => {
    Object.assign(db.item, { provider_status: "disputed", status: "disputed", status_payload: { dispute: { receipt: "r" }, last_provider_event_occurred_at: "2026-10-05T10:00:00Z" } });
    for (let index = 0; index < 2; index += 1) {
      const result = await run(event("del-1", "invoice.partially_paid", { occurred_at: "2026-10-06T10:00:00Z" }));
      expect(result.results).toEqual([expect.objectContaining({ outcome: "processed", reason: "part_payment_recorded_during_dispute" })]);
    }
    expect(db.item).toMatchObject({ provider_status: "disputed", status: "disputed", status_payload: { dispute: { receipt: "r" }, last_provider_event_occurred_at: "2026-10-05T10:00:00Z" } });
    expect((db.item.status_payload as { part_payments_during_dispute: unknown[] }).part_payments_during_dispute).toEqual([
      expect.objectContaining({ event_id: "del-1", occurred_at: "2026-10-06T10:00:00.000Z" })]);
    expect(db.portal).toEqual([]);
    // Motprov: utan tvist ändrar delbetalningen läget som förut.
    Object.assign(db.item, { provider_status: "unpaid", status: "sent", status_payload: {} });
    await run(event("del-2", "invoice.partially_paid"));
    expect(db.item.provider_status).toBe("partially_paid");
  });
});
