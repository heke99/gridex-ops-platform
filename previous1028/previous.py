"""One private hook only, after successful case_negative of hooks.py. No server setup."""
from pathlib import Path
import datetime as dt, json,base64,hashlib,xml.etree.ElementTree as ET
from collections import Counter
import re
def previous(c):
    assert __debug__ and c['db']=='case_negative' and c['tmp'].startswith('/dev/shm/c1007-')
    qa,rpc,lit,doc,log,pin=[c[k] for k in ('query','rpc','literal','doc','log','pin')]
    old='f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c'
    new='23008cec40a858afcc0374f3ce82a415bd7cdeb1a65d8f13f521edeafffabdb3'
    assert hashlib.sha256(c['raw']).hexdigest()==c['source']['sourceSha256']==old
    assert c['saved']['published'] is True and c['decision']['decisionId']==c['saved']['decisionId']
    assert Counter(o['reason'] for o in c['owners'].values())==Counter({None:87,'route':86})
    assert all(c['owners'][k]['reason'] is None for k in ('97003','97167','97173'))
    p=c['j']/'previous1028'
    assert p.resolve()==Path('/workspace/gridex-kontroll/las337/previous1028')
    raw=pin(p/'companies.xml',new)
    fixture=json.loads(pin(p/'data.json','78e4613720d347241630857a0ea2360196b4efbdb885a8098d11bffe1113d807'))
    pin(p/'app.cjs','e72944bd1bf080fa137ac78db432e1e9f8f1b4644970ab9e7879c8cf152fb37e')
    stamp=ET.fromstring(raw).find('Header').attrib['GeneratedAt']
    when=dt.datetime.fromisoformat(stamp)
    assert when==dt.datetime.fromisoformat(c['generated'])+dt.timedelta(minutes=5)
    assert dt.timedelta(0)<dt.datetime.now(dt.timezone.utc)-when<dt.timedelta(days=1)
    assert len(fixture)==373 and all(x['email'].endswith('.invalid') for x in fixture)
    assert qa('second isolated guard',"""select current_database()='case_negative' and inet_server_addr() is null
       and current_setting('listen_addresses')='' and current_setting('server_version_num')::int/10000=17
       and current_setting('data_directory')="""+lit(c['tmp']+'/data')+";")=='t'
    assert qa('first journal',c['audit'])=='1'
    actor=c['actor']
    c['invariant']('previous first','1|1|1|1|1|1')
    alias_test="""SELECT count(*) FROM public.platform_actor_aliases z JOIN public.platform_actor_roles h
        ON h.actor_id=z.actor_id AND h.actor_role='ASP' AND h.is_active AND h.role_source='actor_registry_ui'
        AND h.metadata=z.metadata JOIN public.platform_actor_identifiers i ON i.actor_id=z.actor_id
        AND i.identifier_type='EdielId' AND i.is_verified JOIN public.platform_market_actors a
        ON a.id=z.actor_id AND a.name=z.alias JOIN public.platform_actor_import_runs x
        ON x.id::text=h.metadata->>'importRunId' WHERE z.alias_source='actor_registry_ui' AND z.is_verified
        AND z.confidence=1 AND i.identifier_value IN ('97003','97167');"""
    assert qa('existing verified aliases',alias_test)=='2'
    aliases=c['image'](['public.platform_actor_aliases'])
    aliases_hash=qa('prior aliases',aliases)
    register=c['image'](c['register']+['gridex_registry_import.previous_electricity_stops','gridex_registry_import.batches',
                                    'gridex_registry_import.electricity_sources','gridex_registry_import.publication_plans'])
    baseline=qa('prior register and holds',register)
    snap=rpc('ediel_registry_review_snapshot_v1',actor)
    record=json.loads(c['js'](p/'app.cjs',json.dumps(snap,ensure_ascii=False)))
    assert record['files']==c['rec']['files']
    def route_map(r):
        return {(v['edielId'],v['family']):v['routeSha256'] for v in r['plan']['publication']['routes'] if v['status']=='candidate'}
    original=route_map(c['rec']);incoming=route_map(record)
    assert len(original)==339 and len(incoming)==338 and incoming.keys()<=original.keys()
    assert {k for k,v in original.items() if incoming.get(k)!=v}=={('97167','PRODAT'),('97173','UTILTS')}
    old_rows=json.loads(qa('two prior verified routes',"""SELECT jsonb_object_agg_unique(t.party_id,jsonb_build_array(t.id,t.actor_id,t.communication_address))
     FROM public.platform_actor_routes t JOIN gridex_registry_import.route_market_current z ON z.route_id=t.id
     WHERE z.source_sha256="""+lit(old)+""" AND t.environment='production' AND t.registry_market='EL'
       AND t.party_id IN ('97167','97173') AND t.is_verified AND t.status='active' AND NOT t.auto_send_allowed;"""))
    assert set(old_rows)=={'97167','97173'}
    plan=doc(record['plan'])
    proposal=doc(record['plan']['publication'])
    def unchanged(label,counts):
        assert qa('old register preserved '+label,register)==baseline
        c['invariant']('second '+label,counts)
    # Independent prior-state oracle before preview, in its own rollback scope.
    # This is not a service grant. The simulated superadmin never calls a private RPC.
    guarded="BEGIN; SET LOCAL statement_timeout='8000ms'; "
    transition=json.loads(qa('isolated previous-route plan',guarded+
        'SELECT gridex_registry_import.previous_electricity_plan_v1('+proposal+','+lit(new)+',NULL); ROLLBACK;'))
    assert transition['previousSha256']==old and transition['newSha256']==new
    assert transition['priorPlanId']==c['saved']['planId'] and len(transition['stops'])==2
    expected={}
    for s in transition['stops']:
        k=s['edielId']
        assert k not in expected and [s['routeId'],s['actorId'],s['address']]==old_rows[k]
        family,why=('PRODAT','changed_wire') if k=='97167' else ('UTILTS','missing_owner')
        assert s['family']==family and s['reason']==why and s['address']=='el'+k+'@sagolund.invalid'
        assert s['oldWireSha256']==original[k,family] and s['candidateWireSha256']==incoming.get((k,family))
        assert s['before']==dict(status='active',autoSend=False,verified=True)
        assert s['held']==dict(status='needs_review',autoSend=False,verified=False)
        expected[k]=s
    assert set(expected)==set(old_rows)
    held_sql="""SELECT count(*), count(*) FILTER(WHERE h.previous_sha256="""+lit(old)+""" AND h.incoming_sha256="""+lit(new)+"""
       AND h.prior_plan="""+lit(c['saved']['planId'])+""" AND h.route_id=t.id AND h.actor_id=t.actor_id
       AND t.communication_address=h.old_address AND t.status='needs_review' AND NOT t.is_verified AND NOT t.auto_send_allowed
       AND h.old_wire=gridex_certificate_trust.ca_route_digest_v1(t.party_id,t)
       AND ((t.id="""+lit(old_rows['97167'][0])+""" AND t.party_id='97167' AND h.reason='changed_wire')
        OR (t.id="""+lit(old_rows['97173'][0])+""" AND t.party_id='97173' AND h.reason='missing_owner')))
       FROM gridex_registry_import.previous_electricity_stops h LEFT JOIN public.platform_actor_routes t ON t.id=h.route_id;"""
    assert qa('isolated holds and rollback',guarded+'SELECT gridex_registry_import.apply_previous_electricity_stops_v1('+
        ','.join((proposal,lit(new),'NULL',doc(transition)))+');'+held_sql+' ROLLBACK;')=='2|2'
    unchanged('prior holds rollback','1|1|1|1|1|1')
    log('PASS two previous paths stopped independently and restored. 337 unaffected candidates.')
    source=rpc('ediel_archive_registry_preview_v1',','.join([actor,lit(base64.b64encode(raw).decode()),lit(new),lit(snap['snapshotHash']),plan]))
    assert source['sourceSha256']==new and source['previewId']!=c['source']['previewId']
    args=','.join([actor,lit(source['previewId']),plan,doc(record['records'])])
    try: preview=rpc('ediel_preview_registry_changes_v1',args)
    except RuntimeError:
        unchanged('failed preview','2|1|1|1|1|1')
        raise
    assert preview['previewId']==source['previewId'] and preview['decisionId'] is None and preview['published'] is False
    effect,=preview['effects']
    assert effect['version']==4 and not effect['legacyAutoHolds']
    prior=effect['previousElectricityHolds']
    assert {k:v for k,v in prior.items() if k!='results'}==transition
    assert len(prior['results'])==2
    results={r['routeId']:r for r in prior['results']}
    for eid,s in expected.items():
        result=results[s['routeId']]
        assert result['oldRightRetained'] is False
        if eid=='97173':
            assert result['disposition']=='no_replacement' and result['replacement'] is None
        else:
            assert result['disposition']=='separate_route'
            replace=result['replacement']
            assert replace['address']=='ny97167@sagolund.invalid' and replace['wireSha256']==incoming['97167','PRODAT']
            assert replace['status']=='needs_review' and replace['verified'] is False and replace['autoSend'] is False
    owners=effect['ownerResults']['owners']
    assert set(owners)==set(c['owners'])-{'97173'}
    assert owners['97167']['reason']=='contact' and owners['97167']['families']==[]
    assert all(o['reason']==c['owners'][k]['reason'] and o['families']==c['owners'][k]['families']
               for k,o in owners.items() if k!='97167')
    unchanged('preview','2|2|1|1|1|1')
    binding=preview['bindingSha256']
    assert re.fullmatch('[a-f0-9]{64}',binding) and binding!=c['binding']
    follow=args+','+lit(binding)
    try: decision=rpc('ediel_confirm_registry_changes_v1',follow)
    except RuntimeError:
        unchanged('failed confirm','2|2|1|1|1|1')
        raise
    assert decision['published'] is False and decision['previewId']==source['previewId'] and decision['bindingSha256']==binding
    assert decision['decisionId'] and decision['decisionId']!=c['decision']['decisionId']
    unchanged('confirm','2|2|2|2|1|1')
    try: saved=rpc('ediel_commit_registry_changes_v1',follow)
    except RuntimeError:
        unchanged('failed commit','2|2|2|2|1|1')
        raise
    assert saved['published'] is True and saved['decisionId']==decision['decisionId'] and saved['bindingSha256']==binding
    assert all(saved[k]!=c['saved'][k] for k in ['receiptId','uiRunId','planId'])
    c['invariant']('second commit','2|2|2|2|2|2')
    assert qa('prior journal preserved',c['audit'])=='1'
    assert qa('permanent two holds',held_sql)=='2|2'
    assert qa('aliases unchanged',aliases)==aliases_hash and qa('verified aliases retained',alias_test)=='2'
    assert qa('older roles preserved',c['roles'])==c['oldroles']
    assert qa('no effective path for removed or changed actor',"""SELECT count(*),count(*) FILTER(WHERE status='active' OR auto_send_allowed OR is_verified),
      count(*) FILTER(WHERE party_id='97167' AND message_family='PRODAT' AND status='needs_review'
       AND communication_address='ny97167@sagolund.invalid') FROM public.platform_actor_routes
      WHERE party_id IN ('97167','97173') AND registry_market='EL' AND environment='production';""")=='3|0|1'
    routes=json.loads(qa('new full route list',"""SELECT jsonb_agg(jsonb_build_array(t.party_id,t.message_family,
        gridex_certificate_trust.ca_route_digest_v1(t.party_id,t),t.status,t.is_verified))
        FROM public.platform_actor_routes t JOIN gridex_registry_import.route_market_current c ON c.route_id=t.id
        WHERE c.source_sha256="""+lit(new)+""" AND t.environment='production' AND t.registry_market='EL'
        AND t.party_id=t.interchange_party_id AND NOT t.auto_send_allowed;"""))
    assert len(routes)==338 and {(k,family):h for k,family,h,status,ok in routes}==incoming
    assert all((status=='active' and ok) if owners[k]['reason'] is None else (status!='active' and not ok)
               for k,family,h,status,ok in routes)
    assert qa('new journal',"""SELECT count(*) FROM public.audit_logs l JOIN gridex_registry_import.electricity_sources s
        ON s.plan_id::text=l.metadata->>'planId' JOIN gridex_registry_import.batches b ON b.ui_run_id::text=l.entity_id
        WHERE l.action='registry_electricity_source_committed' AND l.actor_user_id="""+actor+
        ' AND l.id='+lit(saved['receiptId'])+" AND l.metadata->>'bindingSha256'="+lit(binding)+
        ' AND s.plan_id='+lit(saved['planId'])+' AND b.ui_run_id='+lit(saved['uiRunId'])+' AND b.source_sha256='+lit(new)+
        " AND l.metadata->>'decisionId'="+lit(decision['decisionId'])+';')=='1'
    log('PASS synthetic second file. 337 identical route fingerprints, 2 permanent previous holds, 1 held replacement, aliases intact, 2 linked receipts, no automatic sends or queues.')
