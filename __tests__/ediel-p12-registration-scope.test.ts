import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { importEdielP12CertificateAction } from '@/app/admin/ediel/certificates/actions'
import Certificates from '@/app/admin/ediel/certificates/page'

const io = vi.hoisted(() => ({ from:vi.fn(), candidates:vi.fn(), preview:vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url:string) => { throw new Error(decodeURIComponent(url)) }, unstable_rethrow: vi.fn(),
}))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ findCanonicalTenantCandidatesByLegalEdielId:io.candidates }))
vi.mock('@/lib/ediel/security/envP12CertificateValidator', () => ({ validateP12FromEnvReferences:io.preview }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({ userId:'admin' }),
  requirePlatformAdminActionAccess: async () => ({ userId:'admin',companyId:'company' }),
}))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId:'company' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from:io.from } }))

it('förklarar kravet för P12 via miljövariabler och visar befintliga bolagsbundna certifikat', async () => {
  const data = ['tenant_owned','route_specific'].map(scope => ({
    id:scope, company_id:'company', scope, environment:'test', usage:'inbound_private',
    display_name:'Befintligt ' + scope, status:'active', p12_secret_reference:'env:SYNTHETIC_P12',
  }))
  io.from.mockImplementation((table:string) => {
    if (table==='companies') return { select:() => ({data:[{id:'company',name:'Testbolaget'}]}) }
    expect(table).toBe('ediel_certificates')
    const query = { select:()=>query, not:()=>query, order:()=>query, limit:()=>query, or:()=>({data}) }
    return query
  })
  const html = renderToStaticMarkup(await Certificates({ searchParams: Promise.resolve({
    certStatus:'error', certMessage:'Bolagsbundna P12-certifikat kräver en verifierad bolagskoppling.',
  }) }))
  expect(html).toMatch(/<option value="encryption" selected="">Kryptering<\/option>/)
  expect(html).not.toContain('value="both" selected=""')
  expect(html.match(/aria-describedby="certificate-purpose-help"/g)).toHaveLength(2)
  expect(html).toContain('Välj Kryptering för inkommande Ediel-post.')
  expect(html).toContain('ändra syftet till Signering.')
  expect(html).toContain('P12 via miljövariabler kan bara registreras för delad användning här.')
  expect(html).toContain('Ingen registrering gjordes. Den här sidan kan inte verifiera bolagskopplingen.')
  expect(html).toContain('Testbolaget')
  for (const row of data) expect(html).toContain(row.display_name)
})

it.each([
  ['tenant_owned','inbound_private'], ['route_specific','inbound_private'],
  ['tenant_owned','sender_signing'], ['route_specific','sender_signing'],
  ['okänd','inbound_private'], ['', 'inbound_private'], [null,'inbound_private'],
  ['dubbel','inbound_private'],
])('nekar obunden P12 via miljövariabler för %s, %s före läsning eller skrivning', async (scope,usage) => {
  vi.clearAllMocks()
  io.candidates.mockResolvedValue([])
  const form = new FormData()
  for (const [k,v] of Object.entries({
    environment:'test', mailboxEmail:'synthetic@example.test', ownerEdielId:'99999',
    companyId:'company', p12SecretReference:'env:SYNTHETIC_P12', passwordSecretReference:'env:SYNTHETIC_PIN',
  })) form.set(k,v)
  form.set('certificateUsage',String(usage))
  if (scope==='dubbel') {
    form.append('scope','platform_shared')
    form.append('scope','tenant_owned')
  } else if (scope!==null) form.set('scope',scope)
  await expect(importEdielP12CertificateAction(form)).rejects.toThrow(
    'certStatus=error&certMessage=Bolagsbundna P12-certifikat kräver en verifierad bolagskoppling.',
  )
  expect(io.candidates).not.toHaveBeenCalled()
  expect(io.preview).not.toHaveBeenCalled()
  expect(io.from).not.toHaveBeenCalled()
})
