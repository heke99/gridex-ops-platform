// Native proof for gridex_ediel_technical_ack.envelope(text): UNB sender (0004)
// and receiver (0010) components are bounded to 35 characters each. Before the
// fix `u->2||u->3` parsed as `((u->2)||u)->3` and checked the wrong element.
import {expect, it} from 'vitest'
import {dollar, isolatedNativeSql as sql} from './helpers/isolated-native-sql'

const unb = (sender: string, receiver: string) =>
  `UNB+UNOC:3+${sender}+${receiver}+261201:1200+REF00000000001++23-DDQ-PRODAT'UNH+1+UTILTS:D:02B:UN:E5SE1B'UNT+2+1'UNZ+1+REF00000000001'`
const envelope = (raw: string) => sql<{e: unknown}>(`SELECT jsonb_build_object('e',gridex_ediel_technical_ack.envelope(${dollar(raw)}))`).e
const id35 = 'A'.repeat(35), id36 = 'A'.repeat(36)

it('accepts 35-character sender and receiver identifiers', () => {
  expect(envelope(unb(`${id35}:14`, `${id35}:14`))).toMatchObject({sender: [id35, '14'], receiver: [id35, '14']})
})

it('accepts a three-component sender within bounds', () => {
  expect(envelope(unb('12345:14:ROUTE', '54321:14'))).toMatchObject({sender: ['12345', '14', 'ROUTE'], receiver: ['54321', '14']})
})

it('rejects a 36-character sender identifier', () => {
  expect(envelope(unb(`${id36}:14`, '54321:14'))).toBeNull()
})

it('rejects a 36-character receiver identifier', () => {
  expect(envelope(unb('12345:14', `${id36}:14`))).toBeNull()
})

it('rejects a 36-character receiver routing component', () => {
  expect(envelope(unb('12345:14', `54321:14:${id36}`))).toBeNull()
})

it('keeps owner, ACL, volatility and search_path of the replaced function', () => {
  expect(sql(`SELECT jsonb_build_object('volatile',provolatile,'secdef',prosecdef,'config',proconfig,'args',pg_get_function_identity_arguments(oid),'result',pg_get_function_result(oid))
    FROM pg_proc WHERE oid='gridex_ediel_technical_ack.envelope(text)'::regprocedure`))
    .toEqual({volatile: 'i', secdef: false, config: ['search_path=pg_catalog'], args: 'p_raw text', result: 'jsonb'})
})
