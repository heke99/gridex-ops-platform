type Company = {id:string; name:string; org_number:string|null; production_ediel_id:string|null}
type Contact = {company_id:string; recipient_type:string; contact_name:string; contact_email:string}
type Agent = {company_id:string; ediel:string}

export function networkDraft(company:Company,contact?:Contact|null,agent?:Agent|null) {
  const id = company.production_ediel_id?.trim()
  if (!id || !/^\d{5}$/.test(id) || !company.org_number?.trim() || !company.name?.trim()
    || !contact || contact.company_id!==company.id || contact.recipient_type!=='Nätföretag'
    || !contact.contact_name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.contact_email)) return null
  if (id==='21660' ? !!agent : (!agent || agent.company_id!==company.id || agent.ediel!=='21660')) return null
  const lines = [
    'Bolag: '+company.name,'Organisationsnummer: '+company.org_number,'Ediel-id: '+id,
    agent ? 'Ombud i underlaget: Gridex El AB (Ediel-id 21660)' : 'Inget ombud',
    'Kontakt: '+contact.contact_name+' <'+contact.contact_email+'>',
  ]
  if (lines.some(line=>/[\r\n]/.test(line))) return null
  return ['Hej!', '', 'Här är våra uppgifter för Ediel.',...lines,'','Bekräfta gärna att uppgifterna stämmer.'].join('\n')
}
