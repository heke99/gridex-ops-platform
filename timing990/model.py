"""Static cost model only. No database or application invocation."""
import ast, hashlib, re, statistics
from pathlib import Path
src=Path('/tmp/gridex-maintenance870')
logs=Path(__file__).resolve().parent.parent/'registry982'
def pinned(path,want):
 data=path.read_bytes()
 if hashlib.sha256(data).hexdigest()!=want:raise SystemExit('STOP input changed '+path.name)
 return data.decode()
def check(test):
 if not test: raise SystemExit('STOP outside model')
log2,log3,log4=[pinned(logs/f,h) for f,h in (
 ('second.log','5bd86d1ff35e0435e207fe058f2da5512733adc69d7efe2453a2f9757322c9ee'),
 ('third.log','c1d3ba95ca1ccee3a1f63dffd5aeb4f8b21d539db7b484849a5fcb9f142ea921'),
 ('fourth.log','97b808b49935ce12571e3316abd2e6b109f03913e43bddcedb820ac0640fdf82'))]
check("set statement_timeout='8000ms';" in pinned(logs/'real.cjs','1b3aad96d4f8f9f30d5f095e6ff4aa8e6d989885e2e780913ba7e21ea3071969'))
code=pinned(src/'lib/actor-registry/confirmElectricityChanges.ts','dbe1789f28a4c9b458e4cc6a0db56d1f82e3960e93b4d387528f40d295e8eedf')
preview=pinned(src/'lib/actor-registry/previewElectricityChanges.ts','0f552c6f4bcde25f959c7647ba8a7836b808775688db2749dfd7a18d448a0237')
check(code.index('await prepareElectricityChanges(')<code.index('ediel_confirm_registry_changes_v1')<code.index('ediel_commit_registry_changes_v1'))
check('ediel_preview_registry_changes_v1' in preview)
migration=pinned(src/'supabase/migrations/20270120679266_registry_combined_effects.sql','a4580f2e9d0b05dfbd1e1ddd9857b5038d49299467aab29e4e63fa2123752231')
pinned(src/'supabase/migrations/20270120679267_registry_review_actions.sql','6b04761d198088fea8c0ace4d3a89e417210bea83018f8698fc88ce0173c3283')
schema=pinned(src/'supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
def body(n):
 pattern='CREATE FUNCTION '+n+'('
 i=schema.index(pattern)
 tag=re.search(r' AS (\$\w*\$)',schema[i:i+2000])[1]
 return schema[i:schema.index(tag+';',i)+len(tag)+1]
def registry(n):return body('gridex_registry_import.'+n)
sim=registry('simulate_registry_write_v4')
commit=registry('commit_registry_write_v1')
write=registry('write_preview_v1')
check(sim.count('require_write_binding_v1(')==1 and write.count('require_write_binding_v1(')==2)
check("IF p_mode='preview' THEN" in write and "IF p_mode<>'preview' THEN" in write)
check("IF eligible>0 THEN" in registry('verify_owner_outcomes_v1'))
check(registry('verify_owner_outcomes_v1').count('public.ediel_verify_imported_grid_owners_v1(')==2)
check("review_effects_v1(p_actor,p_preview,p_plan,p_records,'require',p_binding)" in commit)
check(registry('review_effects_v1').count('simulate_registry_write_v4(')==1)
check('preview' in body('public.ediel_preview_registry_changes_v1') and "'confirm'" in body('public.ediel_confirm_registry_changes_v1'))
check('position(convert_to(fragment' in registry('require_write_binding_v1'))
check(migration.count('gridex_registry_import.electricity_state_v1(')==7)
for word,expect in [('electricity_state_v1',(5,2)),('owner_state_v1',(3,2)),('ediel_apply_actor_registry_v1',(1,1)),('verify_owner_outcomes_v1',(1,1))]:
 a,b=(source.count('.'+word+'(') for source in [sim,commit])
 check((a,b)==expect)
 print(word,'preview',a,'confirm',a,'commit',a+b,'final click',3*a+b)
locks={}
for func in [registry('lock_import_graph_v1'),sim,registry('previous_electricity_plan_v1')]:
 for sql,mode in re.findall(r'LOCK TABLE ([^;]+?) IN ([A-Z ]+) MODE;',func):
  for table in re.findall(r'\w+\.\w+',sql):locks[table]=mode
check(len(locks)==55)
print('direct lock scope',len(locks),{mode:list(locks.values()).count(mode) for mode in sorted(set(locks.values()))})
check(all('actors 374 owners 173 routes 339' in x for x in [log2,log3,log4]))
check(all('None:' not in x for x in [log3,log4]))
print('bindings per final click',6,'fragment checks',6*374,'owner visits',4*173,'or',8*173,'if eligible')
def samples(log):return [int(round(float(x)*1000)) for x in re.findall(r'^(?:simulation|preview repeat) ([0-9.]+) seconds$',log,re.M)]
s=samples(log3)+samples(log4)
check(len(s)==4)
action=ast.literal_eval(re.search(r'^server action (.*)$',log4,re.M)[1])
check(action['calls']==9 and action['preview']==1 and action['rows']==374)
print('ms, empty register preview',samples(log2),'populated preview',s,'median',statistics.median(s),'action',action['ms'])
print('Model only. R = assumed require time; W = assumed extra write time. Strictly below 8000 ms needed.')
print('R_ms  W/R   R+W_ms   margin_ms   margin_after_1s_wait_ms   modeled_action_ms')
for r in [min(s),statistics.median(s),max(s)]:
 for pct in [75,100,125,150]:
  final=r*(1+pct/100)
  print(f'{r:4.1f} {pct:3d}% {final:9.1f} {8000-final:11.1f} {7000-final:20.1f} {action["ms"]+r+final:20.1f}')
print('No decision, publication, service or database operation tested here.')
