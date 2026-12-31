"""Read only CREATE TABLE declarations for the synthetic signature fields."""
from pathlib import Path
import subprocess as s,hashlib,re,json
source='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
content=s.check_output(['git','-C','../execution879','show',source+':supabase/schema.sql'])
assert hashlib.sha256(content).hexdigest()=='483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c'
schema=content.decode()
types={}
for t in ['communication_logs','customer_contracts','customer_contract_signature_requests','tenant_email_outbox','customers','customer_sites','metering_points','customer_addresses','grid_owners']:
    text=schema.split('CREATE TABLE public.'+t+' (')[1].split('\n);')[0]
    types[t]={}
    for l in text.splitlines():
        m=re.match('    (\\w+) (timestamp (?:with|without) time zone|[a-z0-9._]+(?:\\[\\])?)',l)
        if m and m[1]!='CONSTRAINT':
            types[t][m[1]]=m[2]
assert "contract_version text DEFAULT 'v1'::text NOT NULL," in schema
Path('types.json').write_text(json.dumps(types,sort_keys=True,indent=2)+'\n')
