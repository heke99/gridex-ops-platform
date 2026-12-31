"""Pure local synthetic data. No database, environment, clock or user data."""
import json,re,hashlib
from pathlib import Path
import xml.etree.ElementTree as ET
from collections import Counter
cases=[]
eid='97001'
org='9999910013'
name='Sagolundens Modellnät 97001 AB'
second='97002'
org2='9999910021'
name2='Sagolundens Modellnät 97002 AB'
created='2026-03-01T10:00:00Z'
updated='2026-12-27T15:52:54Z'
generated='2026-12-27T15:52:55Z'
imported='2026-12-27T15:52:56Z'
previous='2026-12-27T15:52:54.999999Z'
def company(i=eid,n=name,o=org,roles=('Netowner',)):
 return ('<Company><Name>'+n+'</Name><Identifiers><Key Type="EdielId">'+i+'</Key><Key Type="OrgNo">'+o+'</Key></Identifiers>'
         +'<Roles>'+''.join('<Role>'+s+'</Role>' for s in roles)+'</Roles></Company>')
def market(body,code='EL',country='SE'):
 return '<Market Code="'+code+'" CountryCode="'+country+'">'+body+'</Market>'
def xml(body,stamp=generated):
 return '<CompanyListMessage><Header GeneratedAt="'+stamp+'" SenderApplication="Lokal modell"/>'+body+'</CompanyListMessage>'
x=company()
y=company(second,name2,org2)
def add(label,ok=False,*,role='other',source=None,rec=None,create=created,update=updated,at=imported,group='identity'):
 roles=('Netowner',) if role=='other' else ('Netowner',role)
 record={'edielId':eid,'orgNumber':org,'name':name}
 if rec is not None:record=rec
 if source is None:source=xml(market(company(roles=roles)))
 ET.fromstring(source)
 cases.append(dict(name=label,group=group,role=role,source=source,rec=record,
                   created_at=create,updated_at=update,imported_at=at,expected=ok))

add('one_company',True)
add('org_formatted',True,source=xml(market(company(o='999991-0013'))))
add('first_of_two',True,source=xml(market(x+y)))
add('second_of_two',True,source=xml(market(y+x)))
add('matching_neighbour',True,source=xml(market(x+y)),rec=dict(edielId=second,name=name2,orgNumber=org2))
add('different_market_neighbour',True,source=xml(market(y,'GAS')+market(x)))
add('same_names_other_records_distinct',True,source=xml(market(company(second,name,org2)+x)))
# New records from the same role group cannot supply one missing identity field.
for label,body in [
 ('missing_org',x.replace('<Key Type="OrgNo">'+org+'</Key>','')+y),
 ('missing_name',x.replace('<Name>'+name+'</Name>','')+y),
 ('missing_id',x.replace('<Key Type="EdielId">'+eid+'</Key>','')+y),
 ('duplicate_name',x.replace('</Name>','</Name><Name>'+name+'</Name>')),
 ('second_name',x.replace('</Name>','</Name><Name>'+name2+'</Name>')),
 ('duplicate_org',x.replace('</Identifiers>','<Key Type="OrgNo">'+org+'</Key></Identifiers>')),
 ('second_org',x.replace('</Identifiers>','<Key Type="OrgNo">'+org2+'</Key></Identifiers>')),
 ('duplicate_id',x.replace('</Identifiers>','<Key Type="EdielId">'+eid+'</Key></Identifiers>')),
 ('second_id',x.replace('</Identifiers>','<Key Type="EdielId">'+second+'</Key></Identifiers>')),
 ('duplicate_company',x+x),
 ('second_claim',x+company(eid,name2,org2)),
 ('only_neighbour',y),
 ('different_org_same_name',company(o=org2)),
 ('different_name_same_org',company(n=name2)),
 ('name_from_next_company',company(n=name2)+company(second,name,org2)),
 ('org_from_next_company',company(o=org2)+company(second,name2,org)),
 ('id_from_next_company',company(i=second)+company(eid,name2,org2)),
 ('split_identity',company(n=name2)+company(second,name,org)),
 ('changed_case_of_name',company(n=name.lower())),
 ('org_too_short',company(o=org[:-1])),
 ('org_too_long',company(o='0'+org)),
 ('org_interposed_space',company(o='999991 0013')),
 ('org_hyphen_in_wrong_place',company(o='99999-10013')),
 ('org_prefix',company(o='SE'+org)),
 ('org_double_hyphen',company(o='999991--0013')),
 ('org_letter',company(o='999991-001B')),
 ('org_empty',company(o='')),
 ('empty_name',company(n='')),
 ('empty_id',company(i='')),
 ('extra_org_group',x.replace('</Identifiers>','</Identifiers><Identifiers><Key Type="OrgNo">'+org2+'</Key></Identifiers>')),
 ('one_legal_org_inside_wrong_company',x.replace('<Key Type="OrgNo">'+org+'</Key>','')+company(second,name2,org))
]:
 add(label,source=xml(market(body)))
for label,body in [
 ('gas_only',market(x,'GAS')),('wrong_country',market(x,'EL','NO')),
 ('cannot_borrow_org_from_gas',market(x,'GAS')+market(company(o=org2))),
 ('cannot_borrow_name_from_gas',market(company(n=name2))+market(x,'GAS')),
 ('second_claim_different_country',market(x)+market(company(n=name2),'EL','NO'))
]:
 add(label,source=xml(body))
base=dict(edielId=eid,orgNumber=org,name=name)
for k in base:
 missing=base.copy(); del missing[k]
 add('record_missing_'+k,rec=missing)
 add('record_null_'+k,rec={**base,k:None})
 add('record_wrong_'+k,rec={**base,k:dict(edielId=second,orgNumber=org2,name=name2)[k]})
add('record_noncanonical_org',rec={**base,'orgNumber':'999991-0013'})
for label,v in [
 ('empty_attribute',''),('date_only','2026-12-27'),('offset','2026-12-27T16:52:55+01:00'),
 ('utc_offset','2026-12-27T15:52:55+00:00'),('invalid_date','2026-02-31T15:52:55Z'),
 ('bad_month','2026-13-27T15:52:55Z'),('bad_hour','2026-12-27T24:00:00Z'),
 ('bad_minutes','2026-12-27T15:60:55Z'),('bad_seconds','2026-12-27T15:52:60Z'),
 ('fractional','2026-12-27T15:52:55.000Z'),('no_zone','2026-12-27T15:52:55'),
 ('lowercase_z','2026-12-27T15:52:55z'),('whitespace','2026-12-27T15:52:55Z '),
 ('wrong_year','0000-12-27T15:52:55Z')]:
 # Wide clock envelope to distinguish UTC grammar and actual calendar checks.
 add('header_'+label,source=xml(market(x),v),create='2025-01-01T00:00:00Z',update='2025-02-01T00:00:00Z',at='2028-01-01T00:00:00Z',group='header')
add('header_omitted_attribute',source=xml(market(x)).replace('GeneratedAt="'+generated+'"',''),group='header')
add('header_missing',source='<CompanyListMessage>'+market(x)+'</CompanyListMessage>',group='header')
add('header_repeated',source=xml(market(x)).replace('<Header ','<Header GeneratedAt="'+generated+'"/><Header '),group='header')
add('leapday_ok',True,source=xml(market(x),'2024-02-29T15:52:55Z'),create='2023-01-01T00:00:00Z',update='2024-02-28T15:52:55Z',at='2024-03-01T00:00:00Z',group='header')
for role in ['other','ESP','ASP']:
 def timed(label,ok=False,**args):
  add('clock_'+role+'_'+label,ok,role=role,group='clock',**args)
 timed('valid',True)
 timed('equal_created_updated',True,create=updated)
 timed('strict_microsecond',True,create=previous,update=previous,at=generated)
 timed('equal_import',True,at=generated)
 timed('equal_generation',update=generated)
 timed('after_generation_before_import',update='2026-12-27T15:52:55.000001Z')
 timed('creation_after_update',create=previous)
 timed('import_before_generation',at=previous)
 timed('updated_after_import',update='2026-12-27T15:52:57Z')
 timed('missing_creation',create=None)
 timed('missing_updated',update=None)
 timed('missing_imported',at=None)
 timed('open_creation',create='-infinity')
 timed('open_updated',create='-infinity',update='-infinity')
 timed('open_import',at='infinity')
assert len(cases)==len({r['name'] for r in cases})
data=json.dumps(cases,ensure_ascii=False,separators=(',',':'))
assert '$matrix1006$' not in data
Path('cases.json').write_text(data+'\n')
print('cases',len(cases),Counter((r['group'],r['expected']) for r in cases))
query="""-- Private SELECT only. Each time is supplied as text explicitly with UTC offset.
WITH fixture AS MATERIALIZED (
 SELECT c.*,convert_to(c.source,'UTF8') bytes FROM jsonb_to_recordset(
 $matrix1006$"""+data+"""$matrix1006$::jsonb) AS c(
    name text,"group" text,role text,source text,rec jsonb,
    created_at timestamptz,updated_at timestamptz,imported_at timestamptz,expected boolean)
), sources AS MATERIALIZED (
 SELECT bytes,gridex_registry_import.owner_xml_declarations_v1(bytes) declarations
 FROM (SELECT DISTINCT bytes FROM fixture) x
), actuals AS MATERIALIZED (
 SELECT c.name,c."group",c.role,c.expected,
        gridex_registry_import.historical_identity_v1(c.rec,s.declarations->(c.rec->>'edielId'),
           c.created_at,c.updated_at,c.imported_at) actual
 FROM fixture c JOIN sources s USING(bytes)
)
SELECT count(*) AS cases, count(*) FILTER(WHERE expected) AS expected_true,
       count(*) FILTER(WHERE actual IS TRUE) AS accepted,
       count(*) FILTER(WHERE actual IS FALSE) AS denied,
       count(*) FILTER(WHERE actual IS NULL) AS nulls,
       coalesce(string_agg(name,',' ORDER BY name) FILTER(WHERE actual IS DISTINCT FROM expected),'') AS mismatches
FROM actuals;
"""
Path('load.sql').write_text(query)
print('sha',hashlib.sha256(query.encode()).hexdigest())
