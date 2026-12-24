// Felsökningsraden för ett oläsbart mejl får sparas; andra okända värden nekas som förut.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unreadableMailMessage } from '@/lib/inbound-mail/unreadableMailCase'

const sql = readFileSync('supabase/migrations/20261223920000_ediel_message_standard_email.sql', 'utf8')
const poller = readFileSync('lib/inbound-mail/edielMailboxPoller.part-2.ts', 'utf8')
const BEFORE = `check (message_standard = any (array['edifact'::text, 'xml'::text, 'ai_list'::text]))`
let db: PGlite

const save = (standard: string) => db.query(`insert into public.ediel_messages(message_standard) values ($1)`, [standard])
const definition = async () => (await db.query<{ d: string }>(
  `select pg_get_constraintdef(oid) d from pg_constraint where conname = 'ediel_messages_message_standard_chk'`)).rows[0]?.d

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`create table public.ediel_messages(id uuid default gen_random_uuid(), message_standard text not null,
    constraint ediel_messages_message_standard_chk ${BEFORE});`)
})
afterEach(async () => { await db.close() })

describe('message_standard email', () => {
  it('godtas efter migreringen med värdet som postlådeläsaren skriver, även vid omkörning', async () => {
    const written = [...poller.matchAll(/message_standard: "([a-z_]+)"/g)].map((match) => match[1])
    written.push(String(unreadableMailMessage({ mail: { id: 'prov' }, environment: 'test', attachments: [] }).message_standard))
    expect(written).toContain('email')
    await expect(save('email')).rejects.toThrow(/ediel_messages_message_standard_chk/)
    await db.exec(sql)
    await db.exec(sql)
    for (const value of [...written, 'edifact', 'xml', 'ai_list']) await save(value)
  })

  it('nekar fortfarande ett okänt värde', async () => {
    await db.exec(sql)
    await expect(save('fax')).rejects.toThrow(/ediel_messages_message_standard_chk/)
  })

  it('stoppar utan ändring när spärren har en okänd form eller saknas', async () => {
    await db.exec(`alter table public.ediel_messages drop constraint ediel_messages_message_standard_chk,
      add constraint ediel_messages_message_standard_chk check (message_standard = any (array['edifact']))`)
    const before = await definition()
    await expect(db.exec(sql)).rejects.toThrow(/ediel_message_standard_unexpected_definition/)
    expect(await definition()).toBe(before)
    await db.exec(`alter table public.ediel_messages drop constraint ediel_messages_message_standard_chk`)
    await expect(db.exec(sql)).rejects.toThrow(/ediel_message_standard_unexpected_definition: saknas/)
  })
})
