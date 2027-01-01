// CI skriver releasekvittot efter deploy (Ediel-rättningsplanen steg 4).
// Endpointen kräver en egen hemlighet (EDIEL_RELEASE_RECEIPT_SECRET) i
// Authorization: Bearer. Fingeravtrycket räknas av den körande deployen själv,
// så CI kan inte kvittera en förmåga som inte körs.
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { recordEdielCapabilityReleaseReceipt } from '@/lib/ediel/capabilityGates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function authorized(request: NextRequest): boolean {
  const secret = String(process.env.EDIEL_RELEASE_RECEIPT_SECRET ?? '').trim()
  if (!secret) return false
  const header = request.headers.get('authorization') ?? ''
  const bearer = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : ''
  if (!bearer) return false
  const left = Buffer.from(bearer)
  const right = Buffer.from(secret)
  return left.length === right.length && timingSafeEqual(left, right)
}

const ENVIRONMENTS = ['preview', 'staging', 'production'] as const
type ReceiptEnvironment = typeof ENVIRONMENTS[number]

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  let body: Record<string, unknown>
  try {
    const parsed: unknown = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: 'ediel_release_receipt_invalid' }, { status: 400 })
  }
  const releaseSha = typeof body.releaseSha === 'string' ? body.releaseSha.trim().toLowerCase() : ''
  const ciRunId = typeof body.ciRunId === 'string' ? body.ciRunId.trim() : ''
  const deploymentId = typeof body.deploymentId === 'string' ? body.deploymentId.trim() : ''
  const environment = typeof body.environment === 'string' ? body.environment.trim() : ''
  if (!/^[0-9a-f]{40}$/.test(releaseSha) || !ciRunId || ciRunId.length > 200 || !deploymentId || deploymentId.length > 200
      || !ENVIRONMENTS.includes(environment as ReceiptEnvironment)) {
    return NextResponse.json({ ok: false, error: 'ediel_release_receipt_invalid' }, { status: 400 })
  }
  // Kvittot gäller bara den deploy som svarar: release-SHA ska vara byggets egen.
  const deployedSha = String(process.env.VERCEL_GIT_COMMIT_SHA ?? '').trim().toLowerCase()
  if (deployedSha && deployedSha !== releaseSha) {
    // deployedSha (bakom hemligheten) låter CI logga vilken deploy som svarade medan den väntar på befordran.
    return NextResponse.json({ ok: false, error: 'ediel_release_receipt_wrong_deployment', deployedSha }, { status: 409 })
  }
  try {
    const receipt = await recordEdielCapabilityReleaseReceipt({ ...(body.releaseEvidence !== undefined ? { releaseEvidence: body.releaseEvidence } : {}), releaseSha, ciRunId, deploymentId, environment: environment as ReceiptEnvironment })
    return NextResponse.json({ ok: true, receiptId: receipt.receiptId, capabilityFingerprint: receipt.capabilityFingerprint })
  } catch (error) {
    return internalApiError({ context: 'ediel-release-receipt', error, code: 'ediel_release_receipt_failed', message: 'Releasekvittot kunde inte skrivas.' })
  }
}
