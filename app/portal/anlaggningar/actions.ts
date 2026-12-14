"use server";

import { redirect, unstable_rethrow } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCustomerPortalContext } from "@/lib/customer-portal/db";
import { supabaseService } from "@/lib/supabase/service";
import { strictIsoDate } from "@/lib/time/stockholm";
import { isUuid } from "@/lib/validation/uuid";
import { getPortalMoveOutBlockReason } from "./moveOutAccess";

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

type PortalMoveOutRpc = {
  rpc(name: "gridex_submit_portal_move_out_v1", input: {
    p_company_id: string; p_customer_id: string; p_user_id: string; p_session_id: string; p_attempt_id: string;
    p_site_id: string; p_contract_id: string | null; p_requested_move_out_date: string; p_reason: string | null;
  }): PromiseLike<{ data: { caseId?: string } | null; error: { message?: string } | null }>;
};

export type PortalMoveOutBlockReason = "invalid" | "permission" | "date" | "attempt" | "conflict" | "failed";

function databaseReason(message: string | undefined): PortalMoveOutBlockReason {
  if (message === "portal_move_out_date_invalid") return "date";
  if (message === "move_out_already_active" || message === "portal_move_out_active_submission_conflict") return "conflict";
  if (message === "portal_move_out_attempt_conflict") return "attempt";
  if (message === "portal_move_out_forbidden" || message === "portal_move_out_contract_status_invalid"
    || message === "portal_move_out_invalid_command") return "invalid";
  return "failed";
}

/**
 * K23 (owner decision): the customer reports a move-out from Mina anläggningar.
 * The user and session come from the sign-in; tenant, customer, site and
 * agreement are verified again under locks by the database command.
 */
export async function submitPortalMoveOutAction(formData: FormData) {
  const client = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await client.auth.getUser();
  if (!user || userError) redirect("/login");

  const { data: token, error: claimsError } = await client.auth.getClaims();
  const sessionId = token?.claims.session_id;
  const context = await getCustomerPortalContext();
  const companyId = text(formData, "expected_company_id");
  const customerId = text(formData, "customer_id");
  const siteId = text(formData, "site_id");
  const contractId = text(formData, "contract_id");
  const attempt = text(formData, "intent_id");
  const reason = text(formData, "reason");

  function blocked(why: PortalMoveOutBlockReason): never {
    const query = new URLSearchParams({ move_out: "blocked", reason: why });
    if (isUuid(siteId)) query.set("site_id", siteId);
    redirect(`/portal/anlaggningar?${query}`);
  }

  const accessBlocked = getPortalMoveOutBlockReason(context, companyId, customerId);
  if (accessBlocked) blocked(accessBlocked);
  if (!isUuid(siteId) || !isUuid(attempt) || (contractId && !isUuid(contractId)) || reason.length > 500
    || claimsError || token?.claims.sub !== user.id || typeof sessionId !== "string" || !isUuid(sessionId)) {
    blocked("invalid");
  }
  let requestedDate: string;
  try {
    requestedDate = strictIsoDate(text(formData, "requested_move_out_date"), "Utflyttningsdatum");
  } catch {
    blocked("date");
  }

  let caseId: string | undefined;
  let failure: PortalMoveOutBlockReason = "failed";
  try {
    const { data, error } = await (supabaseService as unknown as PortalMoveOutRpc)
      .rpc("gridex_submit_portal_move_out_v1", {
        p_company_id: companyId, p_customer_id: customerId, p_user_id: user.id, p_session_id: sessionId,
        p_attempt_id: attempt, p_site_id: siteId, p_contract_id: contractId || null,
        p_requested_move_out_date: requestedDate, p_reason: reason || null,
      });
    if (error) failure = databaseReason(error.message);
    else caseId = data?.caseId;
  } catch (error) {
    unstable_rethrow(error);
  }
  if (!caseId || !isUuid(caseId)) blocked(failure);
  redirect(`/portal/arenden/${caseId}`);
}
