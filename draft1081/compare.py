from pathlib import Path as P
s=P('positive.sql').read_text()
i=s.index(" perform set_config('draft1081.prior'")
r=s.index(" if encode(h,'hex')")
s=s[:r]+"""
 if (select count(*) from pg_temp.before_accept)<>1 then raise exception 'expected one snapshot';end if;
 raise notice 'contract changed keys %',(select array_agg(z order by z) from pg_temp.before_accept x cross join jsonb_object_keys(to_jsonb(r)) z where to_jsonb(x)->z is distinct from to_jsonb(r)->z);
 raise notice 'snapshot changed keys %',(select array_agg(z order by z) from pg_temp.before_accept x cross join jsonb_object_keys(x.tenant_communication_snapshot||r.tenant_communication_snapshot) z where x.tenant_communication_snapshot->z is distinct from r.tenant_communication_snapshot->z);
 raise notice 'signed digest verified %, signature proof %',r.tenant_communication_snapshot_sha256=encode(sha256(convert_to(r.tenant_communication_snapshot::text,'UTF8')),'hex'),sig is not null;
end $check$;
rollback;
"""
s=s[:i]+" create temp table before_accept as select x.* from public.customer_contracts x where x.id=ct and x.company_id=co and x.customer_id=cu;\n"+s[i:]
P('compare.sql').write_text(s)
