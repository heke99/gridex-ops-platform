'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { previewElectricityChanges } from '@/lib/actor-registry/previewElectricityChanges'
import type { ElectricityPreview } from '@/lib/actor-registry/previewElectricityChanges'

export type PreviewState =
  | { error:string }
  | { requestedId:string; result:Pick<ElectricityPreview,'previewId'|'sourceSha256'|'effects'|'approval'> }

// Do not return decision bindings, source records or diagnostic fields to the browser.
const display = z.object({
  previewId:z.uuid(),
  sourceSha256:z.string().regex(/^[a-f0-9]{64}$/),
  effects:z.array(z.object({
    id:z.string().regex(/^[0-9]{5}$/), change:z.enum(['new','changed']),
    fields:z.array(z.object({
      label:z.string().min(1), before:z.array(z.string()), after:z.array(z.string()),
    })).min(1),
  })).min(1),
})

export async function previewChangesAction(form:FormData):Promise<PreviewState> {
  const denied = { error:'Du behöver vara inloggad som superadmin för att se ändringarna.' }
  const access = await requirePlatformAdminActionAccess().catch(() => null)
  if (!access?.userId || !access.roles.some(isPlatformSuperAdminRole)) return denied
  const ids = form instanceof FormData ? form.getAll('previewId') : []
  const id = z.uuid().safeParse(ids.length === 1 ? ids[0] : null)
  if (!id.success) return { error:adminProblem('GX-EDIEL-D74', 'Öppna en sparad jämförelse och försök igen.', 'input') }
  try {
    const preview = await previewElectricityChanges(access.userId,id.data)
    const result=display.parse(preview)
    // Only the projection produced by the v4 parser has no private route IDs or database hashes.
    if (preview.approval && preview.previewId===id.data) {
      const {reference,legacy,previous,hasPrevious}=preview.approval
      return {requestedId:id.data,result:{...result,approval:{reference,legacy,previous,hasPrevious}}}
    }
    return { requestedId:id.data, result }
  } catch (error) {
    if (error instanceof Error && error.message === 'registry_legacy_file_decision_requires_review') {
      return { error:'Det finns ett äldre filbeslut för den här kopian. Det måste granskas separat innan du kan gå vidare.' }
    }
    return { error:'Ändringarna kunde inte visas. Kontrollera filens datum och jämför med dagens register igen.' }
  }
}
