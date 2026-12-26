import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: {} }));

import {
  SIGNED_AGREEMENT_FILE_REQUIRED_MESSAGE,
  SIGNED_AGREEMENT_FILE_SIZE_MESSAGE,
  SIGNED_AGREEMENT_FILE_TYPE_MESSAGE,
  SIGNED_AGREEMENT_FILE_UNEXPECTED_MESSAGE,
  SIGNED_AGREEMENT_MAX_BYTES,
  SIGNED_DATE_FUTURE_MESSAGE,
  SIGNED_DATE_INVALID_MESSAGE,
  SIGNING_METHOD_REQUIRED_MESSAGE,
  parseContractSigningMethod,
  resolveContractSigningChoice,
  todayInStockholm,
} from "@/lib/customer-contracts/signingMethod";
import {
  SIGNED_AGREEMENT_REQUIRES_CONTRACT_MESSAGE,
  SIGNING_EMAIL_REQUIRED_MESSAGE,
  resolveIntakeSigningChoice,
  validateContractSigningChoice,
  type CreateCustomerGraphParams,
} from "@/app/admin/customers/actions.part-1";

const pdf = { name: "avtal.pdf", type: "application/pdf", size: 2048 };
const TODAY = "2026-10-10";

describe("resolveContractSigningChoice", () => {
  it("requires an explicit choice", () => {
    expect(resolveContractSigningChoice({ method: "", file: null, signedDate: null, today: TODAY })).toEqual({
      ok: false,
      errors: { signingMethod: SIGNING_METHOD_REQUIRED_MESSAGE },
    });
    expect(parseContractSigningMethod("signed")).toBeNull();
  });

  it("send_for_signing -> pending_signature and sends the link, no import", () => {
    const result = resolveContractSigningChoice({ method: "send_for_signing", file: null, signedDate: null, today: TODAY });
    expect(result).toMatchObject({
      ok: true,
      createStatus: "pending_signature",
      sendSigningLink: true,
      importSignedAgreement: false,
      signedAtIso: null,
    });
  });

  it("draft -> draft without sending", () => {
    const result = resolveContractSigningChoice({ method: "draft", file: null, signedDate: null, today: TODAY });
    expect(result).toMatchObject({ ok: true, createStatus: "draft", sendSigningLink: false, importSignedAgreement: false });
  });

  it("rejects an uploaded file when the choice is not 'already signed'", () => {
    expect(resolveContractSigningChoice({ method: "send_for_signing", file: pdf, signedDate: null, today: TODAY })).toEqual({
      ok: false,
      errors: { signedAgreementFile: SIGNED_AGREEMENT_FILE_UNEXPECTED_MESSAGE },
    });
  });

  it("uploaded_signed requires the file", () => {
    expect(resolveContractSigningChoice({ method: "uploaded_signed", file: null, signedDate: TODAY, today: TODAY })).toEqual({
      ok: false,
      errors: { signedAgreementFile: SIGNED_AGREEMENT_FILE_REQUIRED_MESSAGE },
    });
  });

  it("uploaded_signed accepts only PDF within the size limit", () => {
    const image = resolveContractSigningChoice({
      method: "uploaded_signed",
      file: { name: "avtal.png", type: "image/png", size: 10 },
      signedDate: TODAY,
      today: TODAY,
    });
    expect(image).toEqual({ ok: false, errors: { signedAgreementFile: SIGNED_AGREEMENT_FILE_TYPE_MESSAGE } });
    const disguised = resolveContractSigningChoice({
      method: "uploaded_signed",
      file: { name: "avtal.exe", type: "application/pdf", size: 10 },
      signedDate: TODAY,
      today: TODAY,
    });
    expect(disguised).toEqual({ ok: false, errors: { signedAgreementFile: SIGNED_AGREEMENT_FILE_TYPE_MESSAGE } });
    const big = resolveContractSigningChoice({
      method: "uploaded_signed",
      file: { ...pdf, size: SIGNED_AGREEMENT_MAX_BYTES + 1 },
      signedDate: TODAY,
      today: TODAY,
    });
    expect(big).toEqual({ ok: false, errors: { signedAgreementFile: SIGNED_AGREEMENT_FILE_SIZE_MESSAGE } });
  });

  it("uploaded_signed validates the signing date", () => {
    expect(
      resolveContractSigningChoice({ method: "uploaded_signed", file: pdf, signedDate: "2026-10-11", today: TODAY }),
    ).toEqual({ ok: false, errors: { signedDate: SIGNED_DATE_FUTURE_MESSAGE } });
    expect(
      resolveContractSigningChoice({ method: "uploaded_signed", file: pdf, signedDate: "2026-02-30", today: TODAY }),
    ).toEqual({ ok: false, errors: { signedDate: SIGNED_DATE_INVALID_MESSAGE } });
  });

  it("uploaded_signed defaults the date to today and imports without sending", () => {
    const result = resolveContractSigningChoice({
      method: "uploaded_signed",
      file: pdf,
      signedDate: "",
      today: TODAY,
      uploadedCreateStatus: "draft",
    });
    expect(result).toEqual({
      ok: true,
      method: "uploaded_signed",
      createStatus: "draft",
      importSignedAgreement: true,
      sendSigningLink: false,
      signedDate: TODAY,
      signedAtIso: null,
    });
  });

  it("uploaded_signed with an earlier date passes it as the acceptance time", () => {
    const result = resolveContractSigningChoice({ method: "uploaded_signed", file: pdf, signedDate: "2026-09-01", today: TODAY });
    expect(result).toMatchObject({ ok: true, signedDate: "2026-09-01", signedAtIso: "2026-09-01T12:00:00.000Z" });
  });

  it("todayInStockholm uses Swedish time", () => {
    expect(todayInStockholm(new Date("2026-10-09T22:30:00Z"))).toBe("2026-10-10");
  });
});

function intakeParams(overrides: Partial<CreateCustomerGraphParams>): CreateCustomerGraphParams {
  return {
    contractOfferId: "offer-1",
    contractTypeOverride: null,
    contractStatus: null,
    signedAgreementFile: null,
    requireContractSigningChoice: true,
    contractSigningMethod: null,
    contractSignedDate: null,
    ...overrides,
  } as CreateCustomerGraphParams;
}

describe("admin intake signing choice", () => {
  it("requires a choice when the form creates a contract", () => {
    expect(validateContractSigningChoice(intakeParams({}))).toEqual({
      contractSigningMethod: SIGNING_METHOD_REQUIRED_MESSAGE,
    });
  });

  it("does not require a choice without a contract or for non-form callers", () => {
    expect(validateContractSigningChoice(intakeParams({ contractOfferId: null }))).toEqual({});
    expect(validateContractSigningChoice(intakeParams({ requireContractSigningChoice: false }))).toEqual({});
    expect(resolveIntakeSigningChoice(intakeParams({ requireContractSigningChoice: false }))).toBeNull();
  });

  it("maps file errors to the signed agreement field", () => {
    expect(
      validateContractSigningChoice(intakeParams({ contractSigningMethod: "uploaded_signed", contractSignedDate: "2026-01-02" })),
    ).toEqual({ signedAgreementFile: SIGNED_AGREEMENT_FILE_REQUIRED_MESSAGE });
  });

  it("catalog uploads enter the import via pending_signature, one-off contracts via draft", () => {
    const file = new File(["%PDF-1.4"], "avtal.pdf", { type: "application/pdf" });
    expect(
      resolveIntakeSigningChoice(intakeParams({ contractSigningMethod: "uploaded_signed", signedAgreementFile: file })),
    ).toMatchObject({ ok: true, createStatus: "pending_signature", importSignedAgreement: true, sendSigningLink: false });
    expect(
      resolveIntakeSigningChoice(
        intakeParams({
          contractOfferId: null,
          contractTypeOverride: "fixed",
          contractSigningMethod: "uploaded_signed",
          signedAgreementFile: file,
        }),
      ),
    ).toMatchObject({ ok: true, createStatus: "draft" });
  });

  it("points out a missing invoice fee before creating the customer for a signed one-off agreement", () => {
    const manual = intakeParams({
      contractOfferId: null, contractTypeOverride: "fixed", invoiceFeeSek: null, optionalFeeLines: [],
      contractSigningMethod: "uploaded_signed", signedAgreementFile: new File(["%PDF-1.4"], "avtal.pdf", { type: "application/pdf" }),
    });
    expect(validateContractSigningChoice(manual)).toEqual({ invoiceFeeSek: expect.stringMatching(/fakturaavgift.*0/i) });
    // Ingen elanvändare betalar för fakturan (elmarknadslagen 12 kap. 28 §). Ett avtal från en tidigare dag läses in som det är.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T10:00:00Z") });
    try {
      for (const customerType of ["private", "business"] as const) {
        const today = { ...manual, customerType, contractSignedDate: "2026-06-15" };
        expect(validateContractSigningChoice({ ...today, invoiceFeeSek: 0 })).toEqual({});
        expect(validateContractSigningChoice({ ...today, invoiceFeeSek: 29 })).toEqual({ invoiceFeeSek: expect.stringMatching(/ska vara 0 kr/) });
        expect(validateContractSigningChoice({ ...today, contractSignedDate: "2026-06-14", invoiceFeeSek: 29 })).toEqual({});
      }
    } finally { vi.useRealTimers(); }
    expect(validateContractSigningChoice({ ...manual, contractOfferId: "offer-1" })).toEqual({});
    expect(validateContractSigningChoice({ ...manual, contractSigningMethod: "draft", signedAgreementFile: null })).toEqual({});
    expect(validateContractSigningChoice({ ...manual, requireContractSigningChoice: false })).toEqual({});
  });

  it("send_for_signing for a new customer requires a usable customer email", () => {
    expect(SIGNING_EMAIL_REQUIRED_MESSAGE).toMatch(/e-post/);
    for (const email of [null, "", "   "]) {
      expect(
        validateContractSigningChoice(intakeParams({ contractSigningMethod: "send_for_signing", email, duplicateResolution: "create_new_pending_review" })),
      ).toStrictEqual({ email: SIGNING_EMAIL_REQUIRED_MESSAGE });
    }
    expect(
      validateContractSigningChoice(intakeParams({ contractSigningMethod: "send_for_signing", email: "kund@example.se", duplicateResolution: "create_new_pending_review" })),
    ).toEqual({});
  });

  it("does not demand a form email when the contract is added to an existing customer, or for draft/upload", () => {
    for (const duplicateResolution of ["add_contract_to_existing", "add_site_to_existing", "update_existing"] as const) {
      expect(
        validateContractSigningChoice(intakeParams({ contractSigningMethod: "send_for_signing", email: null, duplicateResolution })),
      ).toEqual({});
    }
    expect(validateContractSigningChoice(intakeParams({ contractSigningMethod: "draft", email: null, duplicateResolution: "create_new_pending_review" }))).toEqual({});
  });

  it("rejects a signed agreement file without a contract", () => {
    const file = new File(["%PDF-1.4"], "avtal.pdf", { type: "application/pdf" });
    expect(
      validateContractSigningChoice(intakeParams({ contractOfferId: null, signedAgreementFile: file })),
    ).toEqual({ signedAgreementFile: SIGNED_AGREEMENT_REQUIRES_CONTRACT_MESSAGE });
  });
});
