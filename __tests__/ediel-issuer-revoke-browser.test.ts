import { expect, it } from 'vitest'
import { clientPage, clientScript, localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'

const sha256 = 'ab'.repeat(32)
const root = { subject:'Provrot',issuer:'Provrot',sha256,validFrom:'2021-01-01T00:00:00Z',validTo:'2099-01-01T00:00:00Z',source:'https://ca.example.invalid/root' }
const issuer = { reviewId:'v3:prov',name:'Provutfärdare',root,intermediates:[],crlSources:['https://ca.example.invalid/list'],blockedReason:null,
  decision:{ id:'provbeslut',approvedAt:'2025-11-20T14:10:00Z',approvedBy:'Prov Granskare',fingerprint:sha256,source:'Expisofts support 7',revocation:null } }

it('bundles the issuer card', async () => {
  await expect(clientScript('issuer')).resolves.toBeTruthy()
}, 60000)

it.skipIf(!localChromium)('revokes only after a separate, final confirmation', async () => {
  const script = await clientScript('issuer')
  await offlineAdmin(async () => clientPage({ issuer },script), async page => {
    const calls:unknown[] = []
    await page.exposeFunction('revoke',(input:unknown) => { calls.push(input); return { ok:true } })
    await page.goto(origin)
    const open = page.getByRole('button',{ name:'Återkalla utfärdaren för alla bolag' })
    await open.dblclick()
    await page.getByText('Återkallelsen går inte att ångra.').waitFor()
    const final = page.getByRole('button',{ name:'Återkalla slutgiltigt' })
    expect(await final.isDisabled()).toBe(true)
    await final.click({ force:true })
    await page.getByRole('checkbox').check()
    await page.getByRole('button',{ name:'Avbryt' }).click()
    await open.click()
    // Cancelling clears the confirmation.
    expect(await page.getByRole('checkbox').isChecked()).toBe(false)
    expect(calls).toEqual([])
    await page.getByRole('checkbox').check()
    await final.click()
    await page.getByText('Beslutet har sparats').waitFor()
    expect(calls).toEqual([{ decisionId:'provbeslut',confirmed:true }])
  })
}, 60000)
