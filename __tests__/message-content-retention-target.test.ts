import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }))
vi.mock('react', async () => ({
  ...await vi.importActual<typeof import('react')>('react'),
  useState: (initial: unknown) => {
    const slot = hooks.at++
    if (!(slot in hooks.slots)) hooks.slots[slot] = initial
    return [hooks.slots[slot], (value: unknown) => { hooks.slots[slot] = value }]
  },
  useRef: (initial: unknown) => {
    const slot = hooks.at++
    if (!(slot in hooks.slots)) hooks.slots[slot] = { current: initial }
    return hooks.slots[slot]
  },
}))
import Workspace from '../app/admin/ediel/message-content-retention/workspace'

type Element = ReactElement<{ children?: unknown; name?: string; onSubmit?: (event: unknown) => void; onChange?: (event: unknown) => void }>
const A = '1aa443a8-9ec4-4761-81f5-c17bbe9e897a', B = '1aa443a8-9ec4-4761-81f5-c17bbe9e897b'
const record = (decisionId: string) => ({ decisionId, reviews: [], revoked: false, purge: null, currentQualified: true })
const fetch = vi.fn()
let values: Record<string, string>

function all(node: unknown, found: Element[] = []): Element[] {
  if (Array.isArray(node)) node.forEach(child => all(child, found))
  else if (node && typeof node === 'object' && 'props' in node) { found.push(node as Element); all((node as Element).props.children, found) }
  return found
}
function screen() {
  hooks.at = 0
  const elements = all(Workspace({ companyId: 'bolag', permissions: ['ediel.retention.review', 'ediel.retention.purge'] }))
  return { forms: elements.filter(item => item.type === 'form'), id: elements.find(item => item.props.name === 'decisionId')! }
}
const submit = (form: Element) => form.props.onSubmit!({ preventDefault() {}, currentTarget: {} })
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const read = async (id: string) => { values = { decisionId: id }; submit(screen().forms[0]); await settle() }
const posts = () => fetch.mock.calls.filter(([, init]) => init.method === 'POST').map(([url]) => url)

beforeEach(() => {
  hooks.slots = []
  fetch.mockReset().mockImplementation(async (url: string) => ({ ok: true, json: async () => record(url.split('/')[4]) }))
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('FormData', function () { return { get: (key: string) => values[key] ?? null } })
})
afterEach(() => vi.unstubAllGlobals())

it('OPS-171: en misslyckad läsning av B lämnar inget beslut att pausa', async () => {
  await read(A)
  expect(screen().forms).toHaveLength(4)
  fetch.mockImplementation(async () => ({ ok: false, json: async () => ({ error: 'Beslutet hittades inte.' }) }))
  await read(B)
  expect(screen().forms).toHaveLength(1)
  expect(posts()).toEqual([])
})
it('OPS-171: ett ändrat id utan ny läsning tar bort åtgärderna', async () => {
  await read(A)
  screen().id.props.onChange!({ target: { value: B } })
  expect(screen().forms).toHaveLength(1)
})
it('OPS-171: ett sent svar för A ersätter inte B', async () => {
  let answerA!: (value: unknown) => void
  fetch.mockImplementationOnce(() => new Promise(resolve => { answerA = resolve }))
  await read(A)
  screen().id.props.onChange!({ target: { value: B } })
  await read(B)
  answerA({ ok: true, json: async () => record(A) })
  await settle()
  values = { outcome: 'hold', reason: 'prov' }
  submit(screen().forms[1])
  await settle()
  expect(posts()).toEqual([`/api/ediel/message-content-retention/${B}/review`])
})
it('OPS-171: ett id med versaler gäller samma beslut, ett annat id gör det inte', async () => {
  fetch.mockImplementation(async (url: string) => ({ ok: true, json: async () => record(url.split('/')[4].toLowerCase()) }))
  await read(A.toUpperCase())
  expect(screen().forms).toHaveLength(4)
  fetch.mockImplementation(async () => ({ ok: true, json: async () => record(A) }))
  await read(B)
  expect(screen().forms).toHaveLength(1)
})
it('en lyckad läsning av B ger pauskommando till B', async () => {
  await read(A)
  await read(B)
  values = { outcome: 'hold', reason: 'prov' }
  submit(screen().forms[1])
  await settle()
  expect(posts()).toEqual([`/api/ediel/message-content-retention/${B}/review`])
  expect(screen().forms).toHaveLength(4)
})
