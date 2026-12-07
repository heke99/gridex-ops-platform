import { unstable_cache } from "next/cache";
import {
  isPublicCompanySlug,
  loadPublishedLegalVersion,
  urlSegmentToLegalType,
  type LegalLookupProbe,
  type PublicLegalCompany,
  type PublicLegalVersion,
} from "@/lib/legal/publicLegalDocuments";

// Data cache for the public, unauthenticated /legal/[slug]/[type]/[versionId]
// page. The page itself renders per request (the nonce CSP needs a fresh nonce),
// so only the database lookup is cached, never the HTML.
//
// Mechanism: `unstable_cache` (next.config.ts does not enable cacheComponents,
// so `'use cache'` is unavailable; see node_modules/next/dist/docs/01-app/
// 02-guides/caching-without-cache-components.md).
//
// Key: PUBLIC_LEGAL_DOCUMENT_CACHE_KEY + the normalized (slug, type segment,
// versionId) arguments. The company is resolved from the slug inside the
// cached function, so (slug, segment, versionId) is every input of the lookup.
// Nothing request- or user-specific (cookies, headers, session) is read.
//
// Staleness: PUBLIC_LEGAL_DOCUMENT_REVALIDATE_SECONDS (300 s, the former
// page-level `revalidate = 300`) with unstable_cache's stale-while-revalidate
// semantics: the first request after the window may still get the old entry
// while it is refreshed, and if the refresh fails (query error) the old entry
// keeps being served until a refresh succeeds. A company deactivation or a
// document status change therefore shows after ~300 s in normal operation.
// A clean not-found result is cached too: it must overwrite a stale found
// entry during refresh (throwing would make Next keep serving the withdrawn
// document). The cost is that a version requested just before publication can
// 404 for up to ~300 s, and lookups with random valid UUIDs each store a small
// null entry (no extra DB load versus no cache; the platform evicts entries).
// The lookup has no clock-based validity window:
// effective_from is only displayed, never compared to now.
export const PUBLIC_LEGAL_DOCUMENT_CACHE_KEY = "public-legal-document-v1";
export const PUBLIC_LEGAL_DOCUMENT_CACHE_TAG = "public-legal-documents";
export const PUBLIC_LEGAL_DOCUMENT_REVALIDATE_SECONDS = 300;

// Only the fields the public page renders. The lookup uses the service-role
// client and its raw rows carry internal ids, tenant profile snapshots and
// source document ids; none of those enter the shared cache.
export type PublicLegalDocumentView = {
  company: Pick<
    PublicLegalCompany,
    | "name"
    | "brand_name"
    | "org_number"
    | "support_email"
    | "primary_contact_email"
    | "phone"
    | "address_line_1"
    | "address_line_2"
    | "postal_code"
    | "city"
    | "country"
  >;
  version: Pick<
    PublicLegalVersion,
    "type" | "version" | "title" | "body" | "published_at" | "effective_from"
  > & { poa_scopes: string[] };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function poaScopes(version: PublicLegalVersion): string[] {
  if (version.type !== "power_of_attorney") return [];
  const raw = version.metadata?.scopes;
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw.map((value) => String(value).trim().toLowerCase()).filter(Boolean),
    ),
  );
}

export function toPublicLegalDocumentView(result: {
  company: PublicLegalCompany;
  version: PublicLegalVersion;
}): PublicLegalDocumentView {
  const { company, version } = result;
  return {
    company: {
      name: company.name,
      brand_name: company.brand_name,
      org_number: company.org_number,
      support_email: company.support_email,
      primary_contact_email: company.primary_contact_email,
      phone: company.phone,
      address_line_1: company.address_line_1,
      address_line_2: company.address_line_2,
      postal_code: company.postal_code,
      city: company.city,
      country: company.country,
    },
    version: {
      type: version.type,
      version: version.version,
      title: version.title,
      body: version.body,
      published_at: version.published_at,
      effective_from: version.effective_from,
      poa_scopes: poaScopes(version),
    },
  };
}

// Thrown out of the cached function when any query failed, so unstable_cache
// stores nothing; the caller still returns the same result an uncached lookup
// would have produced.
class UncacheableLegalLookup extends Error {
  constructor(readonly view: PublicLegalDocumentView | null) {
    super("public legal lookup had a query error; not cached");
  }
}

export async function lookupPublicLegalDocumentView(
  slug: string,
  segment: string,
  versionId: string,
): Promise<PublicLegalDocumentView | null> {
  const probe: LegalLookupProbe = { failed: false };
  const result = await loadPublishedLegalVersion(
    slug,
    segment,
    versionId,
    probe,
  );
  const view = result ? toPublicLegalDocumentView(result) : null;
  // A failed query can hide a higher-priority document or turn a published
  // one into a 404; neither may be pinned for the revalidation window.
  if (probe.failed) throw new UncacheableLegalLookup(view);
  return view;
}

const cachedLookup = unstable_cache(
  lookupPublicLegalDocumentView,
  [PUBLIC_LEGAL_DOCUMENT_CACHE_KEY],
  {
    revalidate: PUBLIC_LEGAL_DOCUMENT_REVALIDATE_SECONDS,
    tags: [PUBLIC_LEGAL_DOCUMENT_CACHE_TAG],
  },
);

/**
 * Cached public legal document lookup for the public page. Inputs that can
 * never match (invalid slug, unknown type, non-UUID id) return null without a
 * database query or a cache entry. A clean not-found for a valid-format
 * lookup is cached so that a withdrawn document is overwritten on refresh.
 */
export async function loadCachedPublicLegalDocument(
  slug: string,
  urlSegment: string,
  versionId: string,
): Promise<PublicLegalDocumentView | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  const normalizedSegment = urlSegment.trim().toLowerCase();
  const normalizedVersionId = versionId.trim().toLowerCase();
  if (
    !isPublicCompanySlug(normalizedSlug) ||
    !urlSegmentToLegalType(normalizedSegment) ||
    !UUID.test(normalizedVersionId)
  ) {
    return null;
  }
  try {
    return await cachedLookup(
      normalizedSlug,
      normalizedSegment,
      normalizedVersionId,
    );
  } catch (error) {
    if (error instanceof UncacheableLegalLookup) return error.view;
    throw error;
  }
}
