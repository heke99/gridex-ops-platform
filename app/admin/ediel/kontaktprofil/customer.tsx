import { z } from 'zod'
import { supabaseService as db } from '@/lib/supabase/service'
import { getCompanyEmailSettings } from '@/lib/email/companyEmailSettings'

const text = z.string().trim().min(1).regex(/^[^\r\n]+$/)
const email = z.string().email()
const companyDetails = z.object({
  id: text, name: text, address_line_1: text, address_line_2: text.nullish(),
  postal_code: text, city: text, website: text,
})
const customerContact = z.object({
  company_id: text, recipient_type: z.literal('Kund'), contact_name: text,
  contact_email: email, contact_phone: text, return_email: email,
})

function ownWebsite(value: string, domain: string) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && (url.hostname === domain || url.hostname.endsWith('.' + domain))
  } catch {
    return false
  }
}

/** Nyttjar enbart det valda bolagets verifierade profil. Inga utskick görs här. */
export async function CustomerPreview({ company }: { company: string }) {
  const [details, profile, settings] = await Promise.all([
    db.from('companies').select('id,name,address_line_1,address_line_2,postal_code,city,website')
      .eq('id', company).maybeSingle(),
    db.from('ediel_contact_profiles').select('company_id,recipient_type,contact_name,contact_email,contact_phone,return_email')
      .eq('company_id', company).eq('recipient_type', 'Kund').maybeSingle(),
    getCompanyEmailSettings(company).catch(() => null),
  ])
  const business = companyDetails.safeParse(details.data)
  const contact = customerContact.safeParse(profile.data)
  if (details.error || profile.error || !business.success || business.data.id !== company
      || !contact.success || contact.data.company_id !== company) {
    return <p role="alert">Kundutkastet är stoppat. Kontrollera bolagets namn, postadress, webbplats och kundprofil med telefon, e-post och returadress.</p>
  }

  const c = business.data
  const p = contact.data
  const domain = settings?.domain?.trim().toLowerCase()
  if (!domain || settings?.company_id !== company || !settings.is_active || settings.sender_mode !== 'verified_domain'
      || settings.verification_status !== 'verified' || !settings.verified_at
      || settings.spf_status !== 'verified' || settings.dkim_status !== 'verified'
      || !['configured','verified'].includes(settings.dmarc_status ?? '')) {
    return <p role="alert">Kundutkastet är stoppat. Kontrollera bolagets avsändardomän, SPF, DKIM och DMARC.</p>
  }
  const addresses = [settings.sender_email, settings.reply_to_email, p.contact_email, p.return_email]
  if (settings.sender_name?.trim() !== c.name || !ownWebsite(c.website, domain)
      || !addresses.every(address => email.safeParse(address).success && address?.toLowerCase().endsWith('@' + domain))) {
    return <p role="alert">Kundutkastet är stoppat. Kontrollera avsändarnamnet, webbplatsen och att alla e-postadresser tillhör bolagets godkända domän.</p>
  }
  return <section className="space-y-2 rounded border p-4">
    <h2 className="font-semibold">Utkast för kunder · inget skickas</h2>
    <p>Från · {c.name} &lt;{settings.sender_email}&gt;<br />
      Svar · {settings.reply_to_email}<br />Retur · {p.return_email}</p>
    <p>{p.contact_name} · {p.contact_phone} · {p.contact_email}</p>
    <p>{[c.name, c.address_line_1, c.address_line_2, c.postal_code + ' ' + c.city].filter(Boolean).join(', ')}<br />{c.website}</p>
  </section>
}
