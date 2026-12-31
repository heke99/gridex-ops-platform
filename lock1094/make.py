from pathlib import Path as P
s=P('base.py').read_text()
s=s.replace("sha='c94102dbb9bedaa003393bbbbac22a09552b9bb14d4ccd9d29ee8a0df885e5b9'","sha='edcaf346a1c2da4d21bc26adde416bb88f03ef899e034d5082233d4d1435d8e0'")
s=s.replace("migration=checked(source/'supabase/migrations/20270120679255_first_mail_gate.sql',sha)","migration=checked(here.parent/'complaint1080/work/supabase/migrations/20270120679293_first_mail_gate.sql',sha)")
s=s.replace("                a(migration)", """                a(Path('../contact923/normalizer-fixture.sql').read_text())
                a('alter table customers add column merged_into_customer_id uuid, add column archived_at timestamptz, add column anonymized_at timestamptz;')
                a(migration)
                assert a.one("select count(*)=1 from pg_trigger where tgname='first_mail_signature_contact' and tgenabled='O';")=='t'""")
for seq in ['1b92604c936aacf1a995abac2849930364b3dbb39917a19145769da53aa4489f','36703948e002c4b8aa23eb5b7dbf87eb9c91a98a02e3ac58e5ba4151ede321be']:
 tag=seq+"')"
 s=s.replace(tag,tag+".replace('add column merged_into_customer_id uuid, ','').replace('alter table public.customers add column archived_at timestamptz,add column anonymized_at timestamptz;','')")
P('base.py').write_text(s)
p=P('probe.py').read_text().replace(" a(Path('../contact923/normalizer-fixture.sql').read_text())"," assert a.one(\"select gridex_first_mail.signature_contact_v1('\"+uid(1)+\"','\"+uid(9)+\"','recipient@example.invalid');\")=='t'").replace(" a(Path('../contact923/contact.sql').read_text())"," assert a.one(\"select gridex_first_mail.signature_contact_v1('\"+uid(1)+\"','\"+uid(23)+\"','recipient@example.invalid');\")=='f'")
P('probe.py').write_text(p)
