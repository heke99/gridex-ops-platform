import { NextRequest } from 'next/server'
import websiteIntegrationOpenApi from '@/docs/openapi/releases/2026-08-04.2/website-integration-v1.json'
import { openApiDocumentResponse } from '@/lib/integrations/openApiResponse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  return openApiDocumentResponse(
    request,
    websiteIntegrationOpenApi,
    'gridex-website-integration-v1-2026-08-04.2.json',
    { cacheControl: 'public, max-age=31536000, immutable', preservePublishedBytes: true },
  )
}
