from pathlib import Path as P
s=P('signedv2.sql').read_text()
assert s.count("'ops_online_poa_v1','Z03',ans")==1
orig="activation,activation,activation,'specific_date',\n   NULL,'internal_offer_switch'"
assert s.count(orig)==1
early=s.replace(orig,"activation,activation,activation,'earliest_possible',\n   activation,'internal_offer_switch'")
def choice(t,m):return t.replace("'ops_online_poa_v1','Z03',ans","'ops_online_poa_v1',"+m+",ans")
P('matrix.sql').write_text(P('second.sql').read_text()+'\n'+choice(s,"'Z04'")+'\n'+early+'\n'+choice(early,"'Z04'"))
P('omit.sql').write_text(choice(s,"NULL").replace("if sig is null or octet_length(sig)<>32 then raise exception 'missing signature';end if;","if sig is not null then raise exception 'unexpected signature';end if;").replace("stable version before and after signing, signed proof","unsigned method has no first-customer proof"))
