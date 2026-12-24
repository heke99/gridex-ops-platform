import {supabaseService} from '@/lib/supabase/service'
import {tenantDb} from '@/lib/supabase/tenantDb'
type ScopedSelect=ReturnType<ReturnType<typeof supabaseService.from>['select']>
import {heldBasisMessage} from './registeredBasisText'
import type {Z03InvoiceeChoice} from './z03InvoiceeChoice'
import {assertEdifactUnocText} from '@/lib/ediel/core/edifactEncoding'
import {invoiceeAddressesDiffer,type InvoiceeAddress,type InvoiceeIdentity,type ProdatInvoiceeObject} from '@/lib/ediel/prodat/prodatInvoicee'

type EndUser={identity:{id:string;qualifier:'SE1'|'SE2';agency:'260'};nameParts:readonly string[];streetParts:readonly string[];postalCode:string;city:string;country:string}
type SiteAddress={street?:string|null;postalCode?:string|null;city?:string|null;country?:string|null}
type ContractBilling={id:string;company_id:string;customer_id:string;invoice_recipient:string|null;billing_street:string|null;billing_postal_code:string|null;billing_city:string|null;billing_country:string|null;billing_address_same_as_site:boolean|null}
export type ContractInvoiceeContext={id:string;idCodeListQualifier:string;idAgency:'260';name:string;nameLines:string[];address:string;addressLines:string[];city:string;postalCode:string;country:string}

const CONVENTION='gridex-customer-contract-billing-lines-v1'
const clean=(value:string|null|undefined)=>typeof value==='string'?value.trim():''
const lines=(parts:readonly string[]):InvoiceeAddress['lines']=>[parts[0]??'',parts[1]??'',parts[2]??'']

/** Adressen som avtalet faktureras till: avtalets egen, annars anläggningens när avtalet säger att de är samma.
 * Är den inte fullständig stoppas meddelandet med ett skäl. Ingen annan adress sätts in i stället. */
function billedAddress(contract:ContractBilling,site:SiteAddress|null,endUser:EndUser):Omit<InvoiceeAddress,'representation'>{
 const own=[contract.billing_street,contract.billing_postal_code,contract.billing_city].map(clean)
 const useSite=own.every(part=>part==='')&&contract.billing_address_same_as_site===true
 const[street,postalCode,city]=useSite?[site?.street,site?.postalCode,site?.city].map(clean):own
 return wireAddress({street,postalCode,city,country:clean(useSite?site?.country:contract.billing_country)},endUser)
}

function wireAddress({street,postalCode,city,country:given}:{street:string;postalCode:string;city:string;country:string},endUser:EndUser):Omit<InvoiceeAddress,'representation'>{
 const country=given||endUser.country
 if(!street||!postalCode||!city)throw Error(heldBasisMessage('prodat_invoicee_held',['contract_billing_address_incomplete']))
 if(street.length>35||city.length>35)throw Error(heldBasisMessage('prodat_invoicee_held',['contract_billing_address_too_long']))
 // NAD+IV bär postnumret utan mellanslag.
 return{lines:[street,'',''],postalCode:postalCode.replace(/\s/g,''),city,country}
}

/** Går texten att skicka? Meddelandets teckenuppsättning saknar till exempel Ł. */
function sendable(value:string):boolean{try{assertEdifactUnocText(value);return true}catch{return false}}

/** P26.A Bilaga 3: ett företagsnamn över 35 tecken fortsätter i det andra fältet, och mottagaren fogar ihop dem.
 * Är det första fältet 34 tecken lägger mottagaren till ett blanksteg. Namnet delas så att det blir helt igen.
 * För en privatperson får hela namnet bara stå i det första fältet. Null när namnet inte får plats. Inget klipps. */
export function invoiceeNameLines(name:string,company:boolean):string[]|null{
 if(name.length<=35)return[name]
 if(!company)return null
 for(let at=35;at>0;at--){
  const space=name[at]===' '
  if(at===34?!space:space||name[at-1]===' ')continue
  const rest=name.slice(space?at+1:at)
  if(rest.length>35)return null
  if(!rest.startsWith(' ')&&name[at-1]!==' ')return[name.slice(0,at),rest]
 }
 return null
}

const nameParts=(value:string)=>value.toLocaleLowerCase('sv').split(/[\s,]+/).filter(Boolean).sort().join(' ')
type Payer={identity:InvoiceeIdentity;nameLines:string[]}
/** Är id:t kundens eget? Ett personnummer kan också stå utan sekel, som organisationsnummer för en enskild firma. */
export function isCustomersOwnId(idType:string,id:string,customers:string|null|undefined):boolean{
 const given=id.replace(/\D/g,''),own=(customers??'').replace(/\D/g,'')
 return given!==''&&(given===own||idType!=='1'&&given.length>=10&&given.slice(-10)===own.slice(-10))
}
/** Den som betalar, med sitt eget namn och id. Fält 250 och 251 är alltid samma persons uppgifter:
 * är mottagaren en annan än kunden och saknas id stoppas meddelandet. Kundens id används aldrig för någon annan. */
function payer(contract:ContractBilling,endUser:EndUser,choice:Z03InvoiceeChoice|null|undefined):Payer{
 if(choice?.kind==='other'){
  if(isCustomersOwnId(choice.idType,choice.id,endUser.identity.id))throw Error(heldBasisMessage('prodat_invoicee_held',['invoicee_id_is_customers']))
  const nameLines=invoiceeNameLines(choice.name,choice.idType==='SE1')
  if(!nameLines)throw Error(heldBasisMessage('prodat_invoicee_held',['invoicee_name_too_long']))
  return{identity:{id:choice.id,qualifier:choice.idType,agency:'260'},nameLines}
 }
 const recipient=clean(contract.invoice_recipient)
 if(!choice&&recipient&&nameParts(recipient)!==nameParts(endUser.nameParts.join(' ')))throw Error(heldBasisMessage('prodat_invoicee_held',['contract_invoicee_identity_missing']))
 return{identity:{...endUser.identity},nameLines:[...endUser.nameParts].slice(0,2)}
}

/** P26.A pp23/82/109: IV is sent when the invoicee's address differs from the
 * end user's. Without a saved choice the invoicee is the customer of the actual contract; its address
 * is the contract's own billing address, or the end user's when the contract
 * bills to the site or registers no separate address. With `site` given the
 * billing address must be complete, see billedAddress. A saved `choice` in the case goes first. */
export async function readContractInvoicee(input:{companyId:string;customerId:string;contractId:string;meteringPointId:string;identityAgency:'9'|'89';endUser:EndUser;site?:SiteAddress|null;choice?:Z03InvoiceeChoice|null}):Promise<{fact:ProdatInvoiceeObject;invoicee:ContractInvoiceeContext|null}>{
 const{data,error}=await(tenantDb(input.companyId).from('customer_contracts')
  .select('id,company_id,customer_id,invoice_recipient,billing_street,billing_postal_code,billing_city,billing_country,billing_address_same_as_site') as ScopedSelect)
  .eq('id',input.contractId).returns<ContractBilling[]>().maybeSingle()
 if(error)throw error
 const contract=data as ContractBilling|null
 if(!contract||contract.company_id!==input.companyId||contract.customer_id!==input.customerId)throw Error('contract_invoicee_scope_mismatch')
 const reference=`customer_contract:${contract.id}`,representation={convention:CONVENTION,reference,mode:1 as const}
 const endUserAddress:InvoiceeAddress={lines:lines(input.endUser.streetParts),postalCode:input.endUser.postalCode,city:input.endUser.city,country:input.endUser.country,representation}
 const separate=contract.billing_address_same_as_site===false&&clean(contract.billing_street)!==''
 const invoiceeAddress:InvoiceeAddress=input.choice?input.choice.kind==='customer'?endUserAddress:{...wireAddress(input.choice,input.endUser),representation}
  :input.site!==undefined?{...billedAddress(contract,input.site,input.endUser),representation}:separate
  ?{lines:[clean(contract.billing_street),'',''],postalCode:clean(contract.billing_postal_code).replace(/\s/g,''),city:clean(contract.billing_city),country:clean(contract.billing_country)||input.endUser.country,representation}
  :endUserAddress
 const differs=invoiceeAddressesDiffer(endUserAddress,invoiceeAddress)===true
 // Utan egen adress skickas ingen fakturamottagare. Då beskriver faktat bara kunden.
 const{identity,nameLines}=differs?payer(contract,input.endUser,input.choice):{identity:{...input.endUser.identity},nameLines:[...input.endUser.nameParts].slice(0,2)}
 const street=invoiceeAddress.lines.filter((line):line is string=>typeof line==='string'&&line!=='')
 if(differs&&![...nameLines,...street,String(invoiceeAddress.city??'')].every(sendable))throw Error(heldBasisMessage('prodat_invoicee_held',['invoicee_not_sendable']))
 const fact:ProdatInvoiceeObject={meteringPointId:input.meteringPointId,identityAgency:input.identityAgency,
  endUser:{identity:{...input.endUser.identity},address:endUserAddress},
  invoicee:{identity,nameLines,address:invoiceeAddress,availability:'available'},
  event:{state:'none',reference},source:{kind:'caller_selection',companyId:input.companyId,reference}}
 return{fact,invoicee:differs?{id:identity.id,idCodeListQualifier:identity.qualifier,idAgency:'260',name:nameLines[0]??'',nameLines,
  address:street[0]??'',addressLines:street,city:String(invoiceeAddress.city??''),postalCode:String(invoiceeAddress.postalCode??''),country:String(invoiceeAddress.country??'')}:null}
}

/** Field 261 (RFF+ANJ) refers to the agreement or mandate behind the message. The contract number is printed on
 * the signed agreement and set by the database. A power of attorney's own reference may hold a signing token. */
export async function readContractAgreementReference(input:{companyId:string;customerId:string;contractId:string}):Promise<string>{
 const{data,error}=await(tenantDb(input.companyId).from('customer_contracts').select('id,company_id,customer_id,contract_number') as ScopedSelect)
  .eq('id',input.contractId).returns<{id:string;company_id:string;customer_id:string;contract_number:string|null}[]>().maybeSingle()
 if(error)throw error
 const contract=data as {company_id:string;customer_id:string;contract_number:string|null}|null
 if(!contract||contract.company_id!==input.companyId||contract.customer_id!==input.customerId)throw Error('contract_agreement_reference_scope_mismatch')
 const reference=clean(contract.contract_number)
 if(!/^[\p{L}\p{N} ._/-]{1,35}$/u.test(reference)||!sendable(reference))throw Error(heldBasisMessage('prodat_agreement_reference_held',['contract_number_not_sendable']))
 return reference
}
