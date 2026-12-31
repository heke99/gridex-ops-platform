import { expect, it } from 'vitest'
import { clientPage, clientScript, localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'

const flags = { approved:false,sendAuthorized:false }
const scope = { companyId:'c1',adminId:'a1',planId:'p1' }
const items = ['70101','70102','70103'].map((id,index) => ({ id,key:String(index + 1).repeat(64) }))

it('bundles the certificate check with its offline actions', async () => {
  await expect(clientScript('recipients')).resolves.toBeTruthy()
}, 60000)

it.skipIf(!localChromium)('pauses, continues past a lost answer and survives a reload with real clicks', async () => {
  const script = await clientScript('recipients')
  await offlineAdmin(async () => clientPage({},script), async page => {
    const steps:string[] = [], receipts:string[] = []
    let release!:() => void
    const held = new Promise<void>(done => { release = done })
    await page.exposeFunction('prepareList',() => ({ ...flags,...scope,status:'prepared',companyName:'Provbolaget',items }))
    await page.exposeFunction('readReceipt',(id:string) => { receipts.push(id); return { ...flags,...scope,status:'read',id,ageMs:null } })
    await page.exposeFunction('runStep',async (item:{ id:string }) => {
      steps.push(item.id)
      if (item.id === '70101') { await held; throw Error('connection') }
      return { ...flags,status:'checked',id:item.id }
    })
    await page.goto(origin)
    await page.getByRole('button',{ name:'Förbered certifikatkontroll' }).click()
    await page.getByRole('button',{ name:'Starta certifikatkontroll' }).dblclick()
    await page.getByRole('button',{ name:'Pausa' }).click()
    release()
    await page.getByText('0 av 3 är klara, 1 behöver kontrolleras och 2 är kvar.').waitFor()
    expect(steps).toEqual(['70101'])
    await page.getByRole('button',{ name:'Fortsätt' }).click()
    await page.getByText('2 av 3 är klara och 1 behöver kontrolleras.').waitFor()
    expect(await page.getByRole('list',{ name:'Behöver kontrolleras' }).innerText()).toContain('70101')
    expect(steps).toEqual(['70101','70102','70103'])
    // Too early to try again. The receipt is read, nothing is started.
    await page.getByRole('button',{ name:'Försök igen med 1 mottagare' }).click()
    await page.getByText('Det är för tidigt att försöka igen.').waitFor()
    await page.getByText(/kan kontrolleras igen från klockan \d\d:\d\d/).waitFor()
    expect(receipts).toEqual(['70101','70101'])
    await page.reload()
    await page.getByRole('button',{ name:'Förbered certifikatkontroll' }).click()
    await page.getByText('2 är redan sparade sedan tidigare').waitFor()
    await page.getByRole('list',{ name:'Behöver kontrolleras' }).waitFor()
    expect(receipts).toHaveLength(3)
    expect(steps).toHaveLength(3)
  })
}, 60000)
