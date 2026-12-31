import type { Page } from '@playwright/test'
import { expect, it } from 'vitest'
import { clientPage, clientScript, localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'

const previewId = '00000000-0000-4000-8000-000000000001', sourceSha256 = 'a'.repeat(64)
const reference = 'b'.repeat(64), receipt = '00000000-0000-4000-8000-000000000009'
const compared = { requestedId:previewId,result:{ previewId,sourceSha256,
  effects:[{ id:'70101',change:'new',fields:[{ label:'Namn',before:[],after:['Provnät'] }] }],
  approval:{ reference,legacy:[],previous:[],hasPrevious:false } } }

it('bundles the registry comparison with its offline actions', async () => {
  await expect(clientScript('registry')).resolves.toBeTruthy()
}, 60000)

async function clicks(finish:(settle:{ done:(value:unknown)=>void; lost:(error:Error)=>void })=>void, check:(page:Page)=>Promise<void>) {
  const script = await clientScript('registry')
  await offlineAdmin(async () => clientPage({ previewId,sourceSha256 },script), async page => {
    let compares = 0
    const saves:unknown[] = []
    let done!:(value:unknown)=>void, lost!:(error:Error)=>void
    const reply = new Promise<unknown>((resolve,reject) => { done = resolve; lost = reject })
    await page.exposeFunction('compare',() => { compares += 1; return compared })
    await page.exposeFunction('confirmChanges',(form:unknown) => { saves.push(form); return reply })
    await page.goto(origin)
    const compare = page.getByRole('button',{ name:/simulerade registerändringar/ })
    await compare.click()
    const save = page.getByRole('button',{ name:/Godkänn filen och genomför/ })
    // An unconfirmed form is not sent and must not lock the comparison.
    await save.click()
    expect(saves).toEqual([])
    expect(await compare.isEnabled()).toBe(true)
    await page.getByRole('checkbox').check()
    await save.dblclick()
    await page.getByText('Beslutet sparas och registret uppdateras').waitFor()
    expect(await compare.isDisabled()).toBe(true)
    await compare.click({ force:true })
    finish({ done,lost })
    await check(page)
    expect(await compare.isDisabled()).toBe(true)
    await compare.click({ force:true })
    await check(page)
    expect(compares).toBe(1)
    expect(saves).toEqual([[['previewId',previewId],['reference',reference],['reviewed','yes']]])
  })
}

it.skipIf(!localChromium)('keeps the receipt on screen when the user clicks compare during and after saving', async () => {
  await clicks(({ done }) => done({ receipt }), page => page.getByText('Kvitto '+receipt).waitFor())
}, 60000)

it.skipIf(!localChromium)('tells the user to reload when the reply is lost', async () => {
  await clicks(({ lost }) => lost(Error('connection')), page =>
    page.getByText('Vänta ett par minuter och ladda om sidan. Där syns om det sparades.').waitFor())
}, 60000)
