import { beforeEach, describe, expect, it, vi } from "vitest";

type Filter = [string, unknown];
type Reply = { data: unknown; error: unknown };
type Handler = (filters: Filter[]) => Reply;

const io = vi.hoisted(() => ({
  queries: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  handlers: {} as Record<
    string,
    (filters: Array<[string, unknown]>) => { data: unknown; error: unknown }
  >,
  store: new Map<string, unknown>(),
  cacheOptions: [] as unknown[],
}));

// In-memory stand-in for the Next data cache with the documented semantics:
// the key is keyParts plus the serialized arguments, a resolved value is
// stored, a thrown error is propagated and nothing is stored.
vi.mock("next/cache", () => ({
  unstable_cache:
    (
      fn: (...args: unknown[]) => Promise<unknown>,
      keyParts: string[],
      options: unknown,
    ) =>
    async (...args: unknown[]) => {
      io.cacheOptions.push(options);
      const key = JSON.stringify([keyParts, args]);
      if (io.store.has(key)) return io.store.get(key);
      const value = await fn(...args);
      io.store.set(key, value);
      return value;
    },
}));

vi.mock("@/lib/supabase/service", () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      io.queries.push({ table, filters });
      const reply = () =>
        (io.handlers[table] ?? (() => ({ data: null, error: null })))(filters);
      const builder: Record<string, unknown> = {
        select: () => builder,
        limit: () => builder,
        order: () => builder,
        or: (value: string) => {
          filters.push(["or", value]);
          return builder;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        maybeSingle: async () => reply(),
        then: (resolve: (value: Reply) => unknown) =>
          resolve({ data: [], error: null }),
      };
      return builder;
    },
  },
}));

import {
  loadCachedPublicLegalDocument,
  lookupPublicLegalDocumentView,
  PUBLIC_LEGAL_DOCUMENT_CACHE_TAG,
  PUBLIC_LEGAL_DOCUMENT_REVALIDATE_SECONDS,
} from "@/lib/legal/publicLegalDocumentCache";

const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const dbError = { code: "57014", message: "statement timeout" };

function value(filters: Filter[], column: string): unknown {
  return filters.find(([name]) => name === column)?.[1];
}

const companyRow = (filters: Filter[]) => ({
  id: "company-uuid",
  name: "Bolag AB",
  slug: String(value(filters, "or")).split(",")[0].replace("slug.eq.", ""),
  org_number: "556000-0000",
  support_email: "kund@bolag.example",
  branding: { brand_name: "Bolag" },
  metadata: { internal: "x" },
});

const legacyRow = (filters: Filter[]) => ({
  id: value(filters, "id"),
  company_id: value(filters, "company_id"),
  type: value(filters, "type"),
  version: "1.0",
  title: `Doc ${String(value(filters, "type"))}`,
  body: "Text",
  status: "published",
  published_at: "2026-01-01T00:00:00Z",
  metadata: {
    scopes: ["meter_data", "Meter_Data", "supplier_switch"],
    tenant_legal_profile_snapshot: { legal_name: "Bolag AB" },
    internal_note: "not public",
  },
});

const handler: Handler = (filters) => ({ data: companyRow(filters), error: null });
const legacy: Handler = (filters) => ({ data: legacyRow(filters), error: null });

function tablesQueried(): string[] {
  return io.queries.map((query) => query.table);
}

beforeEach(() => {
  io.queries = [];
  io.store.clear();
  io.cacheOptions = [];
  io.handlers = { companies: handler, legal_text_versions: legacy };
});

describe("loadCachedPublicLegalDocument", () => {
  it("hits the database once for two calls with the same inputs", async () => {
    const first = await loadCachedPublicLegalDocument("bolag", "privacy", V1);
    const queriesAfterFirst = io.queries.length;
    const second = await loadCachedPublicLegalDocument(" Bolag ", "Privacy", V1.toUpperCase());

    expect(first?.version.title).toBe("Doc privacy_policy");
    expect(queriesAfterFirst).toBeGreaterThan(0);
    expect(io.queries).toHaveLength(queriesAfterFirst);
    expect(second).toEqual(first);
    expect(io.cacheOptions[0]).toEqual({
      revalidate: PUBLIC_LEGAL_DOCUMENT_REVALIDATE_SECONDS,
      tags: [PUBLIC_LEGAL_DOCUMENT_CACHE_TAG],
    });
    expect(PUBLIC_LEGAL_DOCUMENT_REVALIDATE_SECONDS).toBe(300);
  });

  it("keeps different slug, type and version values separate", async () => {
    const base = await loadCachedPublicLegalDocument("bolag", "privacy", V1);
    const otherSlug = await loadCachedPublicLegalDocument("annat", "privacy", V1);
    const otherType = await loadCachedPublicLegalDocument("bolag", "terms", V1);
    const otherVersion = await loadCachedPublicLegalDocument("bolag", "privacy", V2);

    expect(io.queries.filter((query) => query.table === "companies").map((query) => value(query.filters, "or"))).toEqual([
      "slug.eq.bolag,company_slug.eq.bolag",
      "slug.eq.annat,company_slug.eq.annat",
      "slug.eq.bolag,company_slug.eq.bolag",
      "slug.eq.bolag,company_slug.eq.bolag",
    ]);
    expect(base?.version.title).toBe("Doc privacy_policy");
    expect(otherSlug?.version.title).toBe("Doc privacy_policy");
    expect(otherType?.version.title).toBe("Doc terms");
    expect(otherVersion?.version.title).toBe("Doc privacy_policy");
    expect(io.store.size).toBe(4);
  });

  it("does not cache a lookup whose company query failed", async () => {
    io.handlers.companies = () => ({ data: null, error: dbError });
    await expect(loadCachedPublicLegalDocument("bolag", "privacy", V1)).resolves.toBeNull();
    expect(io.store.size).toBe(0);

    io.handlers.companies = handler;
    const recovered = await loadCachedPublicLegalDocument("bolag", "privacy", V1);
    expect(recovered?.version.title).toBe("Doc privacy_policy");
    expect(io.store.size).toBe(1);
  });

  it("does not cache a fallback result reached after an earlier query error", async () => {
    io.handlers.legal_bundle_version_documents = () => ({ data: null, error: dbError });
    const degraded = await loadCachedPublicLegalDocument("bolag", "privacy", V1);
    // Same answer as the uncached lookup, but not stored for the window.
    expect(degraded?.version.title).toBe("Doc privacy_policy");
    expect(io.store.size).toBe(0);

    delete io.handlers.legal_bundle_version_documents;
    io.queries = [];
    await loadCachedPublicLegalDocument("bolag", "privacy", V1);
    expect(tablesQueried()).toContain("companies");
    expect(io.store.size).toBe(1);
  });

  it("does not cache a database error in the final lookup step", async () => {
    io.handlers.legal_text_versions = () => ({ data: null, error: dbError });
    await expect(loadCachedPublicLegalDocument("bolag", "privacy", V1)).resolves.toBeNull();
    expect(io.store.size).toBe(0);
  });

  it("caches a clean not-found result so a withdrawn document overwrites the stale entry", async () => {
    io.handlers.legal_text_versions = () => ({ data: null, error: null });
    await expect(loadCachedPublicLegalDocument("bolag", "privacy", V1)).resolves.toBeNull();
    const queries = io.queries.length;
    await expect(loadCachedPublicLegalDocument("bolag", "privacy", V1)).resolves.toBeNull();
    expect(io.queries).toHaveLength(queries);
  });

  it("returns null from the cached lookup (not a throw) when a document is withdrawn", async () => {
    io.handlers.legal_text_versions = () => ({ data: null, error: null });
    await expect(lookupPublicLegalDocumentView("bolag", "privacy", V1)).resolves.toBeNull();
  });

  it.each([
    ["bad slug", "bo,lag", "privacy", V1],
    ["unknown type", "bolag", "unknown", V1],
    ["non-uuid version", "bolag", "privacy", "not-a-uuid"],
  ])("rejects %s without querying or caching", async (_label, slug, type, versionId) => {
    await expect(loadCachedPublicLegalDocument(slug, type, versionId)).resolves.toBeNull();
    expect(io.queries).toEqual([]);
    expect(io.store.size).toBe(0);
  });

  it("stores only the publicly rendered fields", async () => {
    const view = await loadCachedPublicLegalDocument("bolag", "power-of-attorney", V1);
    expect(view).toEqual({
      company: {
        name: "Bolag AB",
        brand_name: "Bolag",
        org_number: null,
        support_email: null,
        primary_contact_email: null,
        phone: null,
        address_line_1: null,
        address_line_2: null,
        postal_code: null,
        city: null,
        country: null,
      },
      version: {
        type: "power_of_attorney",
        version: "1.0",
        title: "Doc power_of_attorney",
        body: "Text",
        published_at: "2026-01-01T00:00:00Z",
        effective_from: "2026-01-01T00:00:00Z",
        poa_scopes: ["meter_data", "supplier_switch"],
      },
    });
    const stored = JSON.stringify([...io.store.values()]);
    expect(stored).not.toContain("company-uuid");
    expect(stored).not.toContain("internal_note");
    expect(stored).not.toContain("tenant_legal_profile_snapshot");
  });
});
