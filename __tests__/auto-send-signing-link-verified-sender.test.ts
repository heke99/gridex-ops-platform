// Owner decision 2026-12-20 ("Alla kundmejl"): the automatic signing link is customer mail and
// goes only from the company's verified domain. An unverified company gets a controlled notice,
// never a failure that invites a second send, and nothing is logged as a delivery error.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/customer-contracts/onlineSigning", () => ({
  sendOnlineContractSignatureRequest: vi.fn(),
}));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: {} }));

import {
  SIGNING_LINK_FAILED_MESSAGE,
  SIGNING_LINK_SENDER_HELD_MESSAGE,
  SIGNING_LINK_SENDER_UNVERIFIED_MESSAGE,
  autoSendSigningLinkAfterCreate,
  type AutoSendSigningLinkDeps,
} from "@/lib/customer-contracts/autoSendSigningLink";
import { VerifiedSenderRequiredError } from "@/lib/email/verifiedSenderRule";

const input = {
  companyId: "company-gridex-el-2",
  customerId: "customer-1",
  contractId: "contract-1",
  actorUserId: "user-1",
  actorCanWriteContracts: true,
};

const salesChannel = { sales_channel: "telephone_company_initiative", customer_kind: "consumer", call_at: "2026-12-01T09:00:00Z" } as const;

function deps(overrides: Partial<AutoSendSigningLinkDeps> = {}) {
  return {
    loadContract: vi.fn(async () => ({ status: "pending_signature", signed_at: null })),
    loadCustomerEmail: vi.fn(async () => " Kund@Example.se "),
    hasActiveSignatureRequest: vi.fn(async () => false),
    hasValidSigningSite: vi.fn(async () => true),
    loadSalesChannel: vi.fn(async () => salesChannel),
    send: vi.fn(async () => ({ deliveryStatus: "sent" }) as never),
    logError: vi.fn(),
    ...overrides,
  } satisfies AutoSendSigningLinkDeps;
}

describe("autoSendSigningLinkAfterCreate with the verified-sender rule", () => {
  it("returns needs_review with the verification notice when the sender rule refuses the send", async () => {
    const d = deps({ send: vi.fn(async () => { throw new VerifiedSenderRequiredError(input.companyId); }) });
    const result = await autoSendSigningLinkAfterCreate(input, d);
    expect(result).toEqual({
      status: "needs_review",
      email: "kund@example.se",
      message: SIGNING_LINK_SENDER_UNVERIFIED_MESSAGE,
    });
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.logError).not.toHaveBeenCalled();
  });

  it("treats the database signature guard for an unverified sender the same way", async () => {
    const guard = Object.assign(new Error("online_signature_tenant_legal_email_not_ready"), { code: "P0001" });
    const d = deps({ send: vi.fn(async () => { throw guard; }) });
    const result = await autoSendSigningLinkAfterCreate(input, d);
    expect(result).toEqual({
      status: "needs_review",
      email: "kund@example.se",
      message: SIGNING_LINK_SENDER_UNVERIFIED_MESSAGE,
    });
    expect(d.logError).not.toHaveBeenCalled();
  });

  it("reports a link held by the outbox worker as waiting for verification, not as sent", async () => {
    const d = deps({ send: vi.fn(async () => ({ deliveryStatus: "blocked_tenant_state" }) as never) });
    const result = await autoSendSigningLinkAfterCreate(input, d);
    expect(result).toEqual({
      status: "needs_review",
      email: "kund@example.se",
      message: SIGNING_LINK_SENDER_HELD_MESSAGE,
    });
    expect(result.message).not.toContain("skickad till");
  });

  it("keeps other send errors as failures", async () => {
    const d = deps({ send: vi.fn(async () => { throw new Error("smtp_down"); }) });
    const result = await autoSendSigningLinkAfterCreate(input, d);
    expect(result).toMatchObject({ status: "failed", message: SIGNING_LINK_FAILED_MESSAGE });
    expect(d.logError).toHaveBeenCalledTimes(1);
  });

  it("still sends for a verified company", async () => {
    const d = deps();
    const result = await autoSendSigningLinkAfterCreate({ ...input, companyId: "company-gridex-el-ab" }, d);
    expect(result).toEqual({
      status: "sent",
      email: "kund@example.se",
      message: "Signeringslänk skickad till kund@example.se",
    });
  });
});
