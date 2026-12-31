"""Private hooks in the isolated fake1003 branch of batch1022/dual.py only.
No PG startup, socket, schema load or output of raw rows.
"""
from collections import Counter
import hashlib, re

def check(stage, ctx):
    assert __debug__ and stage in ('preview','confirm','commit')
    assert ctx['db']=='case_negative'
    assert hashlib.sha256(ctx['raw']).hexdigest()=='f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c'
    assert len(ctx['data'])==374 and len(ctx['owners'])==173
    assert Counter(o['reason'] for o in ctx['owners'].values())==Counter({None:87,'route':86})
    assert ctx['plan']==ctx['doc'](ctx['rec']['plan']) and ctx['records']==ctx['doc'](ctx['rec']['records'])
    assert ctx['ref']==ctx['literal'](ctx['source']['previewId'])
    assert ctx['actor']==ctx['literal'](ctx['uid'])
    assert ctx['follow']==','.join([ctx['actor'],ctx['ref'],ctx['plan'],ctx['records'],ctx['literal'](ctx['preview']['bindingSha256'])])
    assert '$deny$' not in ctx['follow'] and '\n' not in ctx['follow']
    assert ctx['raw'] and ctx['tmp'].startswith('/dev/shm/c1007-')
    records=ctx['register']+ctx['proofs']+['public.audit_logs','gridex_registry_import.publication_plans']
    query,log,lit=ctx['query'],ctx['log'],ctx['literal']
    expectation={'preview':'1|1|0|0|0|0','confirm':'1|1|1|1|0|0','commit':'1|1|1|1|1|1'}[stage]
    guard="""DO $isolated$ BEGIN
      IF (current_database()='case_negative' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
         AND current_setting('server_version_num')::int/10000=17 AND current_setting('data_directory')="""+lit(ctx['tmp']+'/data')+"""
         AND current_setting('transaction_isolation')='read committed') IS NOT TRUE
      THEN RAISE EXCEPTION 'negative_isolated_fixture_required'; END IF;
    END $isolated$;
    """
    snapshot=ctx['image'](records)
    before=query('negative baseline '+stage,guard+snapshot)
    def unchanged(label):
        assert query('negative unchanged '+label,guard+snapshot)==before
        ctx['invariant']('negative '+label,expectation)
    def denied(name,expected,mutation=''):
        # Only the exact expected P0001 is success. SQL errors and timeouts propagate.
        sql='BEGIN; SET LOCAL statement_timeout=8000; '+guard+mutation+"""
        SET LOCAL ROLE service_role;
        DO $deny$
        BEGIN
          IF current_user<>'service_role' OR current_setting('statement_timeout')<>'8s'
          THEN RAISE EXCEPTION 'negative_wrong_role_or_deadline'; END IF;
          BEGIN
            PERFORM public.ediel_commit_registry_changes_v1("""+ctx['follow']+""");
          EXCEPTION WHEN SQLSTATE 'P0001' THEN
            IF SQLERRM IS DISTINCT FROM """+lit(expected)+""" THEN RAISE; END IF;
            RETURN;
          END;
          RAISE EXCEPTION 'negative_unexpected_success';
        END $deny$;
        ROLLBACK;
        """
        assert query('negative '+name+' '+expected,sql)==''
        unchanged(name)
        log('PASS negative',name,expected)
    if stage=='preview':
        denied('no decision','ediel_registry_write_confirmation_required')
    elif stage=='confirm':
        # Reproduce an immediate second user click carrying the first reference.
        again=ctx['rpc']('ediel_confirm_registry_changes_v1',ctx['follow'])
        assert again==ctx['decision'] and again['published'] is False
        unchanged('same decision twice')
        log('PASS negative duplicate confirm returned the same decision')
        eligible=[r for r in ctx['data'] if 'Netowner' in r['roles'] and set(r['roles']) & {'ESP','ASP'}
                  and ctx['owners'][r['id']]['reason'] is None]
        assert eligible
        row=eligible[0]
        assert re.fullmatch('[0-9]{5}',row['id'])
        role=next(x for x in ('ESP','ASP') if x in row['roles'])
        for target in ('alias','role'):
            table='public.platform_actor_aliases' if target=='alias' else 'public.platform_actor_roles'
            mutation="""
            DO $mutate$
            DECLARE
              alias_id uuid; role_id uuid; k integer;
              source_at timestamptz:="""+lit(ctx['generated'])+"""::timestamptz;
            BEGIN
              SELECT z.id,h.id INTO STRICT alias_id,role_id
                FROM public.platform_actor_identifiers i
                JOIN public.platform_market_actors a ON a.id=i.actor_id
                JOIN public.platform_actor_roles h ON h.actor_id=i.actor_id AND h.is_active
                JOIN public.platform_actor_aliases z ON z.actor_id=h.actor_id AND z.alias=a.name
                JOIN public.platform_actor_import_runs x ON x.id::text=h.metadata->>'importRunId'
               WHERE i.identifier_type='EdielId' AND i.is_verified AND i.identifier_value="""+lit(row['id'])+"""
                 AND h.actor_role="""+lit(role)+""" AND h.role_source='actor_registry_ui'
                 AND z.is_verified AND z.confidence=1 AND z.alias_source='actor_registry_ui'
                 AND z.metadata=jsonb_build_object('importRunId',x.id)
                 AND x.started_at<=h.updated_at AND h.updated_at<=x.completed_at
                 AND z.updated_at<=x.completed_at AND x.completed_at<source_at;
              UPDATE """+table+""" SET updated_at=source_at + interval '1 second'
                WHERE id="""+target+"""_id AND updated_at<source_at;
              GET DIAGNOSTICS k=ROW_COUNT;
              IF k<>1 THEN RAISE EXCEPTION 'negative_update_count'; END IF;
            END $mutate$;
            """
            denied('late '+target,'ediel_registry_commit_before_changed',mutation)
    else:
        denied('duplicate commit','ediel_registry_simulation_stale')
        assert query('negative connected single receipt',ctx['audit'])=='1'
