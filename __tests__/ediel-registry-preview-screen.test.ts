import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { ElectricityChangesPreview } from '@/app/admin/ediel/actors/review/ElectricityChangesPreview'
import { previewChangesAction } from '@/app/admin/ediel/actors/review/previewChangesAction'

const mocks = vi.hoisted(() => ({
  access:vi.fn(), preview:vi.fn(), state:null as unknown, pending:false, submit:vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess:mocks.access }))
vi.mock('@/lib/actor-registry/previewElectricityChanges', () => ({ previewElectricityChanges:mocks.preview }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useActionState:(handler: (previous:unknown, form:FormData) => Promise<unknown>) => {
    mocks.submit.mockImplementation((form:FormData) => handler(mocks.state,form))
    return [mocks.state,mocks.submit,mocks.pending]
  },
}))

const previewId = '00000000-0000-4000-8000-000000000001'
const replacement = '00000000-0000-4000-8000-000000000002'
const sourceSha256 = 'a'.repeat(64)
const result = {
  previewId:replacement, sourceSha256, bindingSha256:'b'.repeat(64),
  effects:[
    { id:'70101', change:'new', fields:[{ label:'Namn',before:[],after:['Sjö <script>'] }] },
    { id:'70102', change:'changed', fields:[{ label:'Nätägare',before:['Föregående'],after:['Nuvarande','Andra'] }] },
  ],
}
function form(...values:string[]) {
  const request = new FormData()
  for (const id of values) request.append('previewId',id)
  return request
}
const screen = (id=previewId,sha=sourceSha256) =>
  renderToStaticMarkup(createElement(ElectricityChangesPreview,{previewId:id,sourceSha256:sha}))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.state = null
  mocks.pending = false
  mocks.access.mockResolvedValue({ userId:'current',roles:['super_admin'] })
  mocks.preview.mockResolvedValue(result)
})

it('only starts from an explicit submit and uses the signed-in identity and private preview id', async () => {
  const first = screen()
  expect(first).toContain('Visa vad som ändras')
  expect(first).not.toContain('70101')
  expect(mocks.access).not.toHaveBeenCalled()
  expect(mocks.preview).not.toHaveBeenCalled()
  const posted = form(previewId)
  posted.set('userId','other')
  posted.set('effects','not reviewed')
  mocks.state = await mocks.submit(posted)
  expect(mocks.preview.mock.calls).toEqual([['current',previewId]])
  const html = screen()
  expect(html).toContain('70101')
  expect(html).toContain('70102')
  expect(html).toContain('Sjö &lt;script&gt;')
  expect(html.split('</section>')[0]).not.toContain('<script>')
  for (const text of ['Nu','Efter ändringen','Föregående','Nuvarande','Andra','Ingen uppgift']) expect(html).toContain(text)
  expect(html).toContain('/admin/ediel/actors/review?preview='+replacement)
  expect(html).not.toMatch(/Godkänn|Publicera/)
  expect(mocks.preview).toHaveBeenCalledTimes(1)
})

it('keeps checksums in a folded detail',async()=>{
  mocks.preview.mockResolvedValueOnce({...result,effects:[{id:'70101',change:'changed',fields:[
    {label:'Namn',before:['A'],after:['B']},{label:'Kontrollsummor',before:['x'],after:['y']}]}]})
  mocks.state = await previewChangesAction(form(previewId))
  expect(screen()).toMatch(/<details[^>]*><summary[^>]*>Kontrollsummor<\/summary><dl/)
  expect(screen()).not.toContain('<h3 class="mb-2 font-semibold">Kontrollsummor')
})

it.each([[],['wrong'],[previewId,replacement]])('rejects missing, invalid or repeated ids %#', async (...values) => {
  mocks.state = await previewChangesAction(form(...values))
  expect(screen()).toContain('role="alert"')
  expect(mocks.preview).not.toHaveBeenCalled()
})

it('checks current superadmin rights on every click, including a retry after role removal', async () => {
  mocks.access.mockResolvedValueOnce({userId:'current',roles:['platform_superadmin']})
    .mockResolvedValueOnce({userId:'current',roles:['platform_admin']}).mockRejectedValueOnce(Error('private'))
  screen()
  mocks.state = await mocks.submit(form(previewId))
  expect(screen()).toContain('70101')
  for (let attempt=0;attempt<2;attempt++) {
    mocks.state = await mocks.submit(form(previewId))
    expect(screen()).toContain('role="alert"')
    expect(screen()).not.toMatch(/70101|private/)
  }
  expect(mocks.preview).toHaveBeenCalledTimes(1)
})

it('hides old results during an update and after changing the source or preview', async () => {
  mocks.state = await previewChangesAction(form(previewId))
  expect(screen(replacement)).not.toContain('70101')
  expect(screen(previewId,'c'.repeat(64))).not.toContain('70101')
  mocks.pending = true
  expect(screen()).toContain('disabled')
  expect(screen()).not.toContain('70101')
})

it('returns only selected display fields, even if a transport object includes private data', async () => {
  mocks.preview.mockResolvedValueOnce({ ...result, records:['private'], effects:result.effects.map(effect => ({
    ...effect, sourceFragment:'private', fields:effect.fields.map(field => ({...field,raw:'private'})),
  })) })
  mocks.state = await previewChangesAction(form(previewId))
  expect(screen()).toContain('70101')
  expect(JSON.stringify(mocks.state)).not.toMatch(/private|bindingSha256|sourceFragment/)
})

it('shows a distinct stop for an earlier file decision and never returns raw diagnostics', async () => {
  mocks.preview.mockRejectedValueOnce(Error('registry_legacy_file_decision_requires_review'))
    .mockRejectedValueOnce(Error('private@example.invalid'))
  mocks.state = await previewChangesAction(form(previewId))
  expect(screen()).toContain('äldre filbeslut')
  mocks.state = await previewChangesAction(form(previewId))
  expect(screen()).toContain('role="alert"')
  expect(JSON.stringify(mocks.state)).not.toContain('private')
})
