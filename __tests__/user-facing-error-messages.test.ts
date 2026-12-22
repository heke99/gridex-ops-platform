// Huvudplan H35 — F008, F009, F010
// Databas- och leverantörstext får aldrig visas för personal eller i API-svar.
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))

import { isSafeUserMessage, userFacingMessage } from '@/lib/http/userMessage'
import { ApiInputError } from '@/lib/api/strictRequest'
import { apiErrorResponse } from '@/lib/admin/apiGuards'

function postgrestError(message: string, code: string) {
  return Object.assign(new Error(message), { code, details: null, hint: null })
}

describe('userFacingMessage', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

  it('keeps our own Swedish sentences', () => {
    expect(userFacingMessage(new Error('Bolag saknas för driftkön.'), { context: 't', fallback: 'Fel.' })).toBe('Bolag saknas för driftkön.')
  })

  it('keeps the Swedish text of our own input errors, which carry a code', () => {
    expect(userFacingMessage(new ApiInputError('Bolaget måste ha minst en ägare.', 'staff_last_admin_required', 409), { context: 't', fallback: 'Fel.' })).toBe('Bolaget måste ha minst en ägare.')
  })

  it.each([
    postgrestError('invalid input syntax for type uuid: "abc"', '22P02'),
    new Error('duplicate key value violates unique constraint "customers_pkey"'),
    new Error('relation "public.secret_table" does not exist'),
    new Error('terms_change_contract_not_found'),
    new Error('Capway 500: {"detail":"internal ref 77ab at https://int.example/x"}'.replace('Capway 500', 'fetch failed')),
  ])('replaces database, client and machine text with the fallback: $message', (error) => {
    const log = quiet()
    expect(userFacingMessage(error, { context: 't', fallback: 'Det gick inte.' })).toBe('Det gick inte.')
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('translates known machine codes, also with details after the colon', () => {
    expect(userFacingMessage(new Error('x_not_found'), { context: 't', fallback: 'Fel.', known: { x_not_found: 'Hittades inte.' } })).toBe('Hittades inte.')
    expect(userFacingMessage(new Error('x_invalid:a,b'), { context: 't', fallback: 'Fel.', known: { x_invalid: 'Ogiltigt.' } })).toBe('Ogiltigt.')
  })

  it('does not treat a non-Error value as safe text', () => {
    const log = quiet()
    expect(userFacingMessage('raw string', { context: 't', fallback: 'Fel.' })).toBe('Fel.')
    log.mockRestore()
  })

  it('isSafeUserMessage rejects empty, very long and code-like text', () => {
    expect(isSafeUserMessage('')).toBe(false)
    expect(isSafeUserMessage('a'.repeat(301))).toBe(false)
    expect(isSafeUserMessage('staff_self_disable_forbidden')).toBe(false)
    expect(isSafeUserMessage('Kunden hittades inte.')).toBe(true)
  })
})

describe('apiErrorResponse', () => {
  it('answers a non-uuid id with 400 and no database text', async () => {
    const response = apiErrorResponse(postgrestError('invalid input syntax for type uuid: "abc"', '22P02'), 403)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Ogiltigt id.' })
  })

  it('keeps our own access and not-found messages with their status', async () => {
    expect(apiErrorResponse(new Error('Du saknar behörighet för valt bolag.'), 500).status).toBe(403)
    const notFound = apiErrorResponse(new Error('Kunden hittades inte.'), 500)
    expect(notFound.status).toBe(404)
    expect(await notFound.json()).toEqual({ error: 'Kunden hittades inte.' })
  })

  it('hides other database errors behind a generic message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = apiErrorResponse(postgrestError('permission denied for table customers', '42501'), 403)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Internt serverfel' })
    log.mockRestore()
  })
})
