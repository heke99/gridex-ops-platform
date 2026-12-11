import { createHash, randomUUID } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { ifNoneMatchMatches } from '@/lib/http/ifNoneMatch'
import { WEBSITE_INTEGRATION_CONTRACT_VERSION } from '@/lib/integrations/websiteIntegrationContract'

export type OpenApiDocumentResponseOptions = {
  cacheControl?: string
  // Use the original serializer for release routes published before metadata normalization.
  preservePublishedBytes?: boolean
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Normalizes release metadata at the final serialization boundary.
 *
 * OpenAPI source files are also materialized by the release tooling, but every
 * canonical and immutable route passes through this function. Keeping the
 * final boundary strict prevents a stale top-level release extension or a
 * copied response description from being served even if a generated JSON file
 * was produced by an older finalizer.
 */
export function normalizeOpenApiDocument(document: unknown): unknown {
  const normalized = JSON.parse(JSON.stringify(document)) as unknown
  if (!isRecord(normalized)) return normalized

  const info = normalized.info
  if (isRecord(info) && typeof info.version === 'string' && info.version.trim()) {
    normalized['x-gridex-release-version'] = info.version.trim()
  }

  const paths = normalized.paths
  if (isRecord(paths)) {
    const syncPath = paths['/api/v1/customer-portal/sync']
    if (isRecord(syncPath)) {
      for (const method of ['post', 'get']) {
        const operation = syncPath[method]
        if (!isRecord(operation)) continue
        const responses = operation.responses
        if (!isRecord(responses)) continue
        const ok = responses['200']
        if (!isRecord(ok)) continue
        ok.description =
          'Tenant- och kundfiltrerad portalsynk med profil, anläggningar, avtal, fakturor, mätvärden, juridik, händelser, dokument, fullmakter och notiser.'
      }
    }
  }

  return normalized
}

export function serializeOpenApiDocument(document: unknown): string {
  return `${JSON.stringify(normalizeOpenApiDocument(document), null, 2)}\n`
}

function prepareOpenApiArtifact(document: unknown, preservePublishedBytes: boolean) {
  const body = preservePublishedBytes
    ? `${JSON.stringify(document, null, 2)}\n`
    : serializeOpenApiDocument(document)
  const documentVersion = isRecord(document) && isRecord(document.info)
    && typeof document.info.version === 'string' && document.info.version.trim()
    ? document.info.version.trim()
    : WEBSITE_INTEGRATION_CONTRACT_VERSION
  const etag = `"${createHash('sha256').update(body).digest('base64url')}"`
  return { body, documentVersion, etag }
}

const openApiArtifacts = new WeakMap<JsonRecord, ReturnType<typeof prepareOpenApiArtifact>>()
const publishedOpenApiArtifacts = new WeakMap<JsonRecord, ReturnType<typeof prepareOpenApiArtifact>>()

function getOpenApiArtifact(document: unknown, preservePublishedBytes: boolean) {
  // The specification routes pass read-only JSON imports. The release manifest is rebuilt per request.
  if (!isRecord(document) || typeof document.openapi !== 'string') {
    return prepareOpenApiArtifact(document, preservePublishedBytes)
  }
  const cache = preservePublishedBytes ? publishedOpenApiArtifacts : openApiArtifacts
  const cached = cache.get(document)
  if (cached) return cached
  const artifact = prepareOpenApiArtifact(document, preservePublishedBytes)
  cache.set(document, artifact)
  return artifact
}

export function openApiDocumentResponse(
  request: NextRequest,
  document: unknown,
  filename: string,
  options: OpenApiDocumentResponseOptions = {},
): Response {
  const { body, documentVersion, etag } = getOpenApiArtifact(document, options.preservePublishedBytes ?? false)
  // Public, unauthenticated documents: always a server-issued id, never the client's x-request-id.
  const requestId = randomUUID()
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control':
      options.cacheControl ??
      'public, max-age=300, stale-while-revalidate=86400',
    'Content-Disposition': `inline; filename="${filename}"`,
    'Content-Type': 'application/json; charset=utf-8',
    ETag: etag,
    Vary: 'If-None-Match',
    'X-Gridex-Contract-Version': documentVersion,
    'X-Request-ID': requestId,
  }

  if (ifNoneMatchMatches(request, etag)) {
    return new Response(null, { status: 304, headers })
  }

  return new Response(body, { status: 200, headers })
}
