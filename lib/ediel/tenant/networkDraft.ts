type Company = {id:string; name:string; org_number:string|null; ediel:string|null}
type Platform = {actor_id:string; environment:string; ediel:string; name:string}
type Contact = {actor_id:string; environment:string; contact_name:string; contact_email:string; contact_phone:string}
type Relation = {company_id:string; environment:string; counterparty_actor_id:string; is_enabled:boolean; valid_from:string; valid_to:string|null}
type Request = {company_id:string; case_reference:string; environment:string}

export function networkDraft({company,platform,contact,relation,request,now}:{
  company:Company; platform:Platform; contact:Contact; relation?:Relation|null; request:Request; now:number
}) {
  const id = company.ediel?.trim()
  if (!id || !/^\d{5}$/.test(id) || !company.org_number?.trim() || !company.name?.trim()
    || !platform.name?.trim() || !platform.ediel || !platform.actor_id || contact.actor_id!==platform.actor_id
    || contact.environment!==platform.environment || request.environment!==platform.environment
    || request.company_id!==company.id || !/^GX-FIR-[A-F0-9]{8,32}$/.test(request.case_reference)
    || !contact.contact_phone?.trim() || !contact.contact_name?.trim()
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.contact_email)) return null
  if (id===platform.ediel) {
    if (relation) return null
  } else if (!relation?.is_enabled || relation.company_id!==company.id || relation.environment!==platform.environment
    || relation.counterparty_actor_id!==platform.actor_id || !(Date.parse(relation.valid_from)<=now)
    || (relation.valid_to!==null && !(now<Date.parse(relation.valid_to)))) return null
  const lines = [
    '['+request.case_reference+'] Ediel · '+company.name, '', 'Hej!', '',
    'Bolag: '+company.name,'Organisationsnummer: '+company.org_number,'Ediel-id: '+id,
    relation ? 'Ombud: '+platform.name+' (Ediel-id '+platform.ediel+')' : 'Inget ombud',
    'Kontakt: '+contact.contact_name+' <'+contact.contact_email+'>','Telefon: '+contact.contact_phone,
  ]
  if (lines.some(line=>/[\r\n]/.test(line))) return null
  return [...lines,'','Behåll gärna ärendereferensen i ämnesraden när ni svarar.'].join('\n')
}
