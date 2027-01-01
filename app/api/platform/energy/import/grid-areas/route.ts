import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { normaliseGridAreaCode } from '@/lib/energy/resolver'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type ImportRow = {
  gridOwnerName?: string | null
  gridAreaName?: string | null
  gridAreaCode?: string | null
  priceArea?: string | null
}

function normaliseRows(body: Record<string, unknown>): ImportRow[] {
  const rows = Array.isArray(body.rows) ? body.rows : Array.isArray(body.data) ? body.data : []
  return rows
    .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object' && !Array.isArray(row)))
    .map((row) => ({
      gridOwnerName: typeof row.grid_owner_name === 'string' ? row.grid_owner_name : typeof row.gridOwnerName === 'string' ? row.gridOwnerName : typeof row.elnatsforetag === 'string' ? row.elnatsforetag : null,
      gridAreaName: typeof row.grid_area_name === 'string' ? row.grid_area_name : typeof row.gridAreaName === 'string' ? row.gridAreaName : typeof row.natomrade_name === 'string' ? row.natomrade_name : null,
      gridAreaCode: typeof row.grid_area_code === 'string' ? row.grid_area_code : typeof row.gridAreaCode === 'string' ? row.gridAreaCode : typeof row.natomradeskod === 'string' ? row.natomradeskod : null,
      priceArea: typeof row.price_area === 'string' ? row.price_area : typeof row.priceArea === 'string' ? row.priceArea : typeof row.elomrade === 'string' ? row.elomrade : null,
    }))
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlatformAdminActionAccess()
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    const generatedAt = body?.generated_at ?? body?.generatedAt
    if (!body || typeof generatedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(generatedAt)) {
      return NextResponse.json({ ok: false, error: 'Ange filens tidpunkt med tidszon i generated_at.' }, { status: 422 })
    }
    const input = Array.isArray(body.rows) ? body.rows : body.data
    const rows = normaliseRows(body).map(row => ({
      code: normaliseGridAreaCode(row.gridAreaCode),
      owner: row.gridOwnerName?.trim() || null,
      area: row.gridAreaName?.trim() || null,
      zone: row.priceArea?.trim().toUpperCase() || null,
    }))
    if (!Array.isArray(input) || !rows.length || rows.length !== input.length) {
      return NextResponse.json({ ok: false, error: 'Kontrollera att filen innehåller hela nätområdesrader.' }, { status: 422 })
    }
    const { data: result, error } = await supabaseService.rpc('gridex_import_grid_area_document_v1' as never, {
      p_actor_user_id: actor.userId, p_generated_at: generatedAt, p_rows: rows,
    } as never)
    if (error?.code === '42501') {
      return NextResponse.json({ ok: false, error: 'Bara en aktiv plattformsadministratör kan läsa in nätområden.' }, { status: 403 })
    }
    if (error?.code === '22000') {
      return NextResponse.json({ ok: false, error: 'En lika ny eller nyare fil finns redan. Kontrollera filens tidpunkt.' }, { status: 409 })
    }
    if (error && ['22023', '22007', '22008'].includes(error.code)) {
      return NextResponse.json({ ok: false, error: 'Kontrollera filens datum, nätområdeskoder, nätägare och elområden.' }, { status: 422 })
    }
    if (error) throw error
    if (!Array.isArray(result) || result.length !== rows.length ||
        result.some((item, index) => !item?.ok || !item.id || item.gridAreaCode !== rows[index].code)) {
      throw new Error('grid_area_document_receipt_invalid')
    }
    return NextResponse.json({ ok: true, seen: rows.length, result })
  } catch (error) {
    return internalApiError({ context: 'grid-area-import', error, code: 'grid_area_import_failed', message: 'Masterimporten kunde inte slutföras.' })
  }
}
