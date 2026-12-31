"""Static alternate-field inputs for historical_identity_v1. No database calls."""
from pathlib import Path
from hashlib import sha256
import json,xml.etree.ElementTree as ET
fixture=Path('cases.json').read_text()
assert sha256(fixture.encode()).hexdigest()=='0d9760bcac9290f94e07704baf9447529472da0325a925068f647158e38e7a6a'
query=Path('load.sql').read_text()
assert sha256(query.encode()).hexdigest()=='52b7e3f240026fbce33e782bed13151f350d8d415d8408573ed083241fa4271a'
initial=json.loads(fixture)[0]
original=initial['source']
cases=[]
def case(tag,before,after,ok=False):
 assert original.count(before)==1
 source=original.replace(before,after)
 ET.fromstring(source)
 cases.append(dict(initial,source=source,group='alternatives',name=tag,expected=ok))
for tag in ['CompanyName','LegalName','OrganisationName','OrganizationName','EdielId','EdielID','EDIELID','Ediel','PartyId','OrgNo','OrgNumber','OrganizationNumber','OrganisationNumber','CompanyRegistrationNumber']:
 case('extra_'+tag,'</Company>','<'+tag+'>97002</'+tag+'></Company>')
for tag in ['EdielId','OrgNo']:
 case('attribute_'+tag,'Type="'+tag+'"','Type="'+tag+'" source="other"')
case('name_attribute','<Name>','<Name source="other">')
case('name_element','<Name>'+initial['rec']['name']+'</Name>','<Name><Other>'+initial['rec']['name']+'</Other></Name>')
case('wrapped_ediel','>97001</Key>','><Value>97001</Value></Key>')
case('wrapped_org','>9999910013</Key>','><Value>9999910013</Value></Key>')
case('two_identifiers','</Identifiers>','</Identifiers><Identifiers/>')
case('duplicate_name_empty','</Name>','</Name><Name/>')
case('duplicate_org_empty','</Identifiers>','<Key Type="OrgNo"/></Identifiers>')
case('nested_duplicate_org','</Identifiers>','</Identifiers><Other><Key Type="OrgNo">9999910021</Key></Other>')
case('company_country','<Company>','<Company CountryCode="NO">')
case('company_role','<Company>','<Company role="SystemSupplier">')
case('alternate_role_element','</Company>','<ActorRole>SystemSupplier</ActorRole></Company>')
case('second_unrelated_identifier','</Identifiers>','<Key Type="EIC">SYNTHETIC</Key></Identifiers>',True)
case('normal_nested_contact','</Company>','<ContactInformation><Name>Fält</Name></ContactInformation></Company>',True)
case('normal_nested_route','</Company>','<EdielAddressing><EDIFACTAddressing><EDIFACTDetails Type="PRODAT"><PartyId>97001</PartyId></EDIFACTDetails></EDIFACTAddressing></EdielAddressing></Company>',True)
case('normal_utf8_whitespace','<Identifiers>','\n     <Identifiers>',True)
payload=json.dumps(cases,separators=(',',':'),ensure_ascii=False)
assert query.count(fixture.rstrip())==1
Path('aliases.sql').write_text(query.replace(fixture.rstrip(),payload))
print(len(cases),sum(x['expected'] for x in cases),sha256(Path('aliases.sql').read_bytes()).hexdigest())
