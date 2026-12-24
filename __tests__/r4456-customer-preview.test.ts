// r4456: NY.57
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string,unknown>
const rows = vi.hoisted(() => ({} as Record<string,Row[]>))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    let found = rows[table]
    const query = {
      select: () => query,
      eq: (key:string,value:string) => { found = found.filter(row=>row[key]===value); return query },
      maybeSingle: async () => ({ data:found.length===1 ? found[0] : null, error:null }),
    }
    return query
  },
} }))
import { CustomerPreview } from '@/app/admin/ediel/kontaktprofil/customer'

const companies = ['alfa','beta','egen']
const preview = async (company='alfa') => renderToStaticMarkup(await CustomerPreview({ company }))
beforeEach(() => {
  rows.companies = companies.map(id=>({id,name:id,website:'https://www.'+id+'.test',address_line_1:'Provvägen 1',postal_code:'12345',city:'Provort'}))
  rows.ediel_contact_profiles = companies.flatMap(company_id=>['Kund','Nätföretag'].map(recipient_type=>({
    company_id, recipient_type, contact_name:recipient_type+' '+company_id,contact_phone:'0700000000',
    contact_email:'kontakt@'+company_id+'.test',return_email:'retur@'+company_id+'.test',
  })))
  rows.company_email_settings = companies.map(company_id=>({
    company_id, domain:company_id+'.test',sender_email:'brev@'+company_id+'.test',reply_to_email:'svar@'+company_id+'.test',sender_name:company_id,
    is_active:true,sender_mode:'verified_domain',verification_status:'verified',verified_at:'2026-01-01T00:00:00Z',
    spf_status:'verified',dkim_status:'verified',dmarc_status:'configured',
  }))
})

it('visar bara rätt bolags kundprofil och egna adresser för tre bolag',async()=>{
  for (const id of companies) {
    const html = await preview(id)
    expect(html).toContain('Kund '+id)
    expect(html).not.toContain('Nätföretag')
    for (const local of ['kontakt','retur','brev','svar']) expect(html).toContain(local+'@'+id+'.test')
    for (const other of companies.filter(c=>c!==id)) expect(html).not.toContain(other+'.test')
  }
})

it.each([
  ['companies','name',''],['companies','website','https://alfa.test.egen.test'],['companies','address_line_1',null],
  ['ediel_contact_profiles','contact_phone',''],['ediel_contact_profiles','return_email','retur@egen.test'],
  ['ediel_contact_profiles','recipient_type','Nätföretag'],['ediel_contact_profiles','contact_email','kontakt@beta.test'],
  ['company_email_settings','is_active',false],['company_email_settings','domain',null],
  ['company_email_settings','sender_mode','fallback_platform_sender'],['company_email_settings','sender_email','brev@egen.test'],
  ['company_email_settings','reply_to_email','svar@beta.test'],['company_email_settings','verification_status','pending_dns'],
  ['company_email_settings','spf_status',null],['company_email_settings','dkim_status','failed'],['company_email_settings','dmarc_status','pending'],
] as const)('stoppar felaktig uppgift %s.%s', async(table,key,value)=>{
  rows[table][0][key]=value
  const html = await preview()
  expect(html).toContain('role="alert"')
  expect(html).not.toContain('@')
  expect(html).not.toContain('egen.test')
})
