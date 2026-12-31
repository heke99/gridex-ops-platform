'use server'

import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'

const flags = { approved: false, sendAuthorized: false } as const
const unavailable = { ...flags, status: 'unavailable' } as const
const review = { ...flags, status: 'review_required' } as const
const key = z.string().length(64).regex(/^[0-9a-f]{64}$/)
const id = z.string().length(5).regex(/^[0-9]{5}$/)
const step = z.strictObject({ id, key })
const empty = z.strictObject({
  status: z.literal('empty'),
  companyName: z.string().trim().min(1),
  approved: z.literal(false),
  sendAuthorized: z.literal(false),
})
const prepared = z.strictObject({
  status: z.literal('prepared'),
  companyName: z.string().trim().min(1),
  items: z.array(z.strictObject({ id, key })).min(1).max(4096),
  approved: z.literal(false),
  sendAuthorized: z.literal(false),
})
const outcome = z.strictObject({
  status: z.enum(['checked', 'held', 'receipt_unknown', 'recorded_unconfirmed']),
  id,
  approved: z.literal(false),
  sendAuthorized: z.literal(false),
})

// The request context supplies both identities. Each operation also checks
// the current superadmin grant and publication in SQL before any lookup.
async function session() {
  const who = await requirePlatformAdminActionAccess()
  if (who.isAdmin !== true || who.isPlatformAdmin !== true) throw Error()
  return { actor: z.uuid().parse(who.userId), company: z.uuid().parse(who.companyId) }
}

async function confirm(original: Awaited<ReturnType<typeof session>>) {
  const current = await session()
  if (current.actor !== original.actor || current.company !== original.company) throw Error()
}

export async function prepareRecipientStepsAction() {
  try {
    const original = await session()
    const { prepareRecipientSteps } = await import('@/lib/ediel/security/publishedRecipientSteps')
    const result = z.union([prepared, empty]).parse(await prepareRecipientSteps())
    if (result.status === 'empty') {
      await confirm(original)
      return result
    }
    if (new Set(result.items.map(item => item.id)).size !== result.items.length ||
        new Set(result.items.map(item => item.key)).size !== result.items.length) return unavailable
    await confirm(original)
    return result
  } catch {
    return unavailable
  }
}

export async function runRecipientStepAction(input: unknown) {
  try {
    const original = await session()
    const selected = step.parse(input)
    const { runRecipientStep } = await import('@/lib/ediel/security/publishedRecipientSteps')
    const result = outcome.parse(await runRecipientStep(selected))
    if (result.id !== selected.id) throw Error()
    await confirm(original)
    return result
  } catch {
    // Includes an interrupted response after a possible write. Never retry
    // or tell the operator that nothing was registered in that case.
    return review
  }
}
