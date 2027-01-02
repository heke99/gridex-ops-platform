'use server'

import { headers } from 'next/headers'
import { evidenceIpHash } from '@/lib/customer-contracts/onlineSigning'
import { allowPublicRequest } from '@/lib/http/publicRateLimit'
import { openCase, requestCaseCode, SecureCaseRefused, secureCaseMessage, type SecureCase } from '@/lib/grid-owners/secureCase'

export type CaseAnswer = { ok: true; session?: string; details?: SecureCase } | { ok: false; message: string; final: boolean }
const RETRY = new Set(['code_wrong', 'code_expired', 'code_missing', 'wait', 'code_not_sent', 'failed'])

async function visitor(): Promise<string | null> {
  const incoming = await headers()
  return evidenceIpHash(incoming.get('x-forwarded-for')?.split(',')[0]?.trim() || incoming.get('x-real-ip'))
}
async function answer(work: (ip: string | null) => Promise<CaseAnswer>): Promise<CaseAnswer> {
  const ip = await visitor()
  if (!allowPublicRequest(`grid-owner-case:${ip ?? 'okand'}`, 20)) return { ok: false, message: secureCaseMessage('too_many_attempts'), final: false }
  try {
    return await work(ip)
  } catch (error) {
    if (error instanceof SecureCaseRefused) return { ok: false, final: !RETRY.has(error.code),
      message: error.code === 'code_not_sent' ? 'Koden kunde inte skickas just nu. Vänta en minut och försök igen.' : secureCaseMessage(error.code) }
    // Bara felets typ. Meddelandet kan innehålla uppgifter ur ärendet.
    console.error('[grid-owner-case] failed', { kind: error instanceof Error ? error.name : 'database' })
    return { ok: false, message: 'Det gick inte att öppna ärendet just nu. Försök igen om en stund.', final: false }
  }
}

export async function requestCodeAction(token: string): Promise<CaseAnswer> {
  return answer(async ip => { await requestCaseCode(String(token ?? ''), ip); return { ok: true } })
}
export async function openCaseAction(token: string, code: string): Promise<CaseAnswer> {
  return answer(async ip => ({ ok: true, ...await openCase(String(token ?? ''), String(code ?? ''), ip) }))
}
