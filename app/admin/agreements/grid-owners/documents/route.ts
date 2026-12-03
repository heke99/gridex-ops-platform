import { NextRequest, NextResponse } from 'next/server'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function gridOwnerAgreementsBucket(): string {
  return process.env.GRID_OWNER_AGREEMENTS_BUCKET ?? 'grid-owner-agreements'
}

function parseStoragePath(value: string | null): { bucket: string; path: string } | null {
  if (!value) return null
  const separator = value.indexOf(':')
  if (separator > 0) return { bucket: value.slice(0, separator), path: value.slice(separator + 1) }
  return { bucket: gridOwnerAgreementsBucket(), path: value }
}

/**
 * The path is query input for the service-role signer. Only literal object
 * names in the grid-owner agreements bucket are signed; another bucket or a
 * traversal/encoded name is treated as an unknown document.
 */
function gridOwnerAgreementObject(value: { bucket: string; path: string }): { bucket: string; path: string } | null {
  if (value.bucket !== gridOwnerAgreementsBucket()) return null
  const path = normalizedStorageObjectName(value.path)
  return path ? { bucket: value.bucket, path } : null
}

const NOT_FOUND = { ok: false, error: 'Dokumentet hittades inte.' }

export async function GET(request: NextRequest) {
  await requirePlatformAdminAccess()
  const parsed = parseStoragePath(request.nextUrl.searchParams.get('path'))
  if (!parsed) return NextResponse.json({ ok: false, error: 'Document path saknas.' }, { status: 400 })

  const object = gridOwnerAgreementObject(parsed)
  if (!object) return NextResponse.json(NOT_FOUND, { status: 404 })

  const { data, error } = await supabaseService.storage.from(object.bucket).createSignedUrl(object.path, 60)
  if (error || !data?.signedUrl) {
    return NextResponse.json({ ok: false, error: 'Kunde inte skapa signerad länk.' }, { status: 404 })
  }

  return NextResponse.redirect(data.signedUrl)
}
