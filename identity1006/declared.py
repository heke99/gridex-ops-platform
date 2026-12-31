"""Private company-number material, no services or contacts."""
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
digits=initial['rec']['orgNumber']
hyphen=digits[:6]+'-'+digits[6:]
wrong='999991-0021'
def case(tag,listed,published,declared,ok=False):
 source=original.replace('>'+digits+'</Key>','>'+listed+'</Key>')
 rec=dict(initial['rec'],orgNumber=published)
 if declared!='omit':rec['raw']={'declaredOrgNumber':declared}
 ET.fromstring(source)
 cases.append(dict(initial,source=source,group='declared',name=tag,rec=rec,expected=ok))
case('xml_exact_hyphen',hyphen,hyphen,hyphen,True)
case('xml_normalized_hyphen',hyphen,digits,hyphen,True)
case('xml_exact_digits',digits,digits,digits,True)
case('lib_reject_hyphen_not_in_xml',digits,hyphen,digits)
case('raw_cannot_override_digits',digits,hyphen,hyphen)
case('record_formatted_missing_raw',hyphen,hyphen,'omit')
case('record_formatted_missing_declared',hyphen,hyphen,None)
case('record_formatted_empty_declared',hyphen,hyphen,'')
case('record_formatted_declared_array',hyphen,hyphen,[hyphen])
case('record_formatted_declared_number',hyphen,hyphen,int(digits))
case('record_formatted_declared_digits',hyphen,hyphen,digits)
case('record_formatted_wrong_declared',hyphen,hyphen,wrong)
case('record_formatted_wrong_record',hyphen,wrong,hyphen)
case('record_formatted_different_actor',wrong,hyphen,hyphen)
case('record_formatted_own_wrong_actor',hyphen,wrong,wrong)
for tag,v in [('space','999991 0013'),('misplaced','99999-10013'),('double','999991--0013'),('prefix','SE999991-0013'),('suffix','999991-0013SE'),('short','999991-001'),('long','999991-00130'),('letter','999991-001B'),('dash','999991–0013')]:
 case('invalid_exact_'+tag,v,v,v)
payload=json.dumps(cases,separators=(',',':'),ensure_ascii=False)
assert query.count(fixture.rstrip())==1
Path('declared.sql').write_text(query.replace(fixture.rstrip(),payload))
print(len(cases),sum(x['expected'] for x in cases),sha256(Path('declared.sql').read_bytes()).hexdigest())
