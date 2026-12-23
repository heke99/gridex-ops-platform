import { NextResponse } from "next/server";
import { apiErrorResponse, jsonError, requireAdminApiAccess } from "@/lib/admin/apiGuards";
import { CONTRACT_TERMS_MESSAGES, ContractTermsError, renderSignedContractTerms } from "@/lib/customer-contracts/frozenContractTerms";
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from "@/lib/customers/protectedIdentity";
import { internalApiError } from "@/lib/http/apiError";
import { loadCustomerTenantContext } from "@/lib/tenant/entityGuards";
import { isUuid } from "@/lib/validation/uuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// "Avtalsvillkor (PDF)" on the customer card: the same villkor.pdf as the customer got
// (lag 2005:59 2 kap. 4 §). Same permission, company check and protected-customer
// question (logged by the database) as the signed agreement.
export async function GET(
  _request: Request,
  context: { params: Promise<{ customerId: string; contractId: string }> },
) {
  const access = await requireAdminApiAccess(["documents.read", "customers.read"]);
  if (access.response) return access.response;
  const { customerId, contractId } = await context.params;
  if (!isUuid(customerId) || !isUuid(contractId)) return jsonError(CONTRACT_TERMS_MESSAGES.contract_not_found, 404);

  let companyId: string;
  try {
    ({ companyId } = await loadCustomerTenantContext(customerId, access.guard));
  } catch (error) {
    return apiErrorResponse(error, 403);
  }
  // R19. The file names the contract of a customer whose details may be restricted.
  if (await protectedCustomerAccess({ companyId, actorUserId: access.guard.userId, customerId, subject: "document" }) === "denied") {
    return jsonError(RESTRICTED_CUSTOMER_MESSAGE, 403);
  }

  try {
    const { bytes, filename } = await renderSignedContractTerms({ companyId, contractId, customerIds: [customerId] });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/pdf",
        "content-length": String(bytes.length),
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "private, no-store, max-age=0",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof ContractTermsError) {
      return jsonError(CONTRACT_TERMS_MESSAGES[error.code], error.code === "contract_not_found" || error.code === "terms_missing" ? 404 : 409);
    }
    return internalApiError({
      context: "customer-contract-terms-download", error, code: "customer_contract_terms_download_failed",
      message: "Avtalsvillkoren kunde inte hämtas.", status: 500,
    });
  }
}
