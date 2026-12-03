import { supabaseService } from "@/lib/supabase/service";

export type InfoRequestPortalReply = {
  id: string;
  customer_id: string;
  site_id?: string | null;
  completion_type: string;
  status: string;
  submitted_payload: Record<string, unknown>;
  linked_info_request_id: string | null;
  created_at: string;
};

type RequestAnchor = { id: string; customer_id: string; site_id?: string | null; created_at: string };

const REPLY_READ_PAGE_SIZE = 200;
const MAX_REPLY_ROWS_PER_BRANCH = 10_000;

/**
 * Matches customer portal completions to info requests: an explicit
 * linked_info_request_id wins; otherwise a historical completion may match
 * the most recent earlier request for the same customer and, when known,
 * the same installation.
 */
export function matchPortalRepliesToRequests(
  requests: RequestAnchor[],
  replies: InfoRequestPortalReply[],
): Map<string, InfoRequestPortalReply[]> {
  const result = new Map<string, InfoRequestPortalReply[]>();
  const byId = new Map(requests.map(request => [request.id, request]));
  const byCustomer = new Map<string, RequestAnchor[]>();
  for (const request of requests) {
    const list = byCustomer.get(request.customer_id) ?? [];
    list.push(request);
    byCustomer.set(request.customer_id, list);
  }
  for (const list of byCustomer.values()) {
    list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  for (const reply of replies) {
    let target: string | null = null;
    if (reply.linked_info_request_id) {
      const linked = byId.get(reply.linked_info_request_id);
      if (linked?.customer_id === reply.customer_id && (!reply.site_id || linked.site_id === reply.site_id)) {
        target = linked.id;
      }
    } else if (reply.completion_type !== "info_request_reply") {
      const replyAt = Date.parse(reply.created_at);
      const candidate = (byCustomer.get(reply.customer_id) ?? []).find(
        (request) => (!reply.site_id || request.site_id === reply.site_id)
          && Date.parse(request.created_at) <= replyAt,
      );
      target = candidate?.id ?? null;
    }
    if (!target) continue;
    const list = result.get(target) ?? [];
    list.push(reply);
    result.set(target, list);
  }
  return result;
}

export async function listPortalRepliesForInfoRequests(
  companyId: string,
  requests: RequestAnchor[],
): Promise<Map<string, InfoRequestPortalReply[]>> {
  if (requests.length === 0) return new Map();
  const customerIds = [...new Set(requests.map((request) => request.customer_id))];
  const earliest = requests
    .map((request) => request.created_at)
    .sort()[0];
  const projection = "id, customer_id, site_id, completion_type, status, submitted_payload, linked_info_request_id, created_at";
  const requestIds = requests.map(request => request.id);

  async function readReplies(branch: "linked" | "historical"): Promise<InfoRequestPortalReply[]> {
    const replies: InfoRequestPortalReply[] = [];
    let after: string | null = null;
    while (true) {
      let query = supabaseService
        .from("customer_portal_completions")
        .select(projection, { count: "exact" })
        .eq("company_id", companyId)
        .in("customer_id", customerIds)
        .gte("created_at", earliest)
        .order("id", { ascending: true })
        .limit(REPLY_READ_PAGE_SIZE);
      query = branch === "linked" ? query.in("linked_info_request_id", requestIds) : query.is("linked_info_request_id", null);
      if (after) query = query.gt("id", after);
      const { data, count, error } = await query;
      if (error) throw error;
      if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count)
        || count < data.length || data.length > REPLY_READ_PAGE_SIZE || replies.length + count > MAX_REPLY_ROWS_PER_BRANCH) {
        throw new Error("Kundportalens svarsunderlag kunde inte läsas fullständigt.");
      }
      for (const reply of data as InfoRequestPortalReply[]) {
        if (typeof reply?.id !== "string" || !reply.id || (after && reply.id <= after)) {
          throw new Error("Svarsunderlagets ordning kunde inte verifieras.");
        }
        replies.push(reply);
        after = reply.id;
      }
      if (data.length === count) return replies;
      if (data.length === 0) throw new Error("En del av kundportalens svarsunderlag saknas.");
    }
  }

  const [linked, historical] = await Promise.all([readReplies("linked"), readReplies("historical")]);
  const replies = [...linked, ...historical].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id),
  );
  return matchPortalRepliesToRequests(requests, replies);
}
