import sys,collections,json
sys.path.insert(0,'<JMF>/fp/v3')
from load import *

def c1c2(a,d,p):
    m=d['motivering']; gf=p['giltig_fran']; i=d['id']
    if gf=='2027-04-01' or '27.A' in m or 'E2SE7A' in m: return '27A-GLOBAL'
    if gf=='2027-07-01' or 'Sistahand' in m: return 'C2-SISTAHAND'
    if d['utfall']=='FEL MOT BESLUT' or 'z04_overdue' in m: return 'C1-Z04-BEVAKNING'
    if i in ('MSG-P-Z04D','MSG-P-Z09D','RT-13'): return 'C2-DATUM-2027-01'
    if i in ('TF-07','Z04D-RECEIVE-FIRST-FEED-FORMAL','Z04D-NEW-CONNECTION','Z04D-MOVE-IN','Z04A-SEND-TIME'): return 'C2-Z04AD-FRIST'
    if '24 h' in m or '24-timmars' in m or '24 timmar' in m or 'ny lagstiftning/24' in m: return 'C1-24H-NAT'
    if 'helgdagskalender' in m: return 'C1-HELGDAG'
    if 'NAD+UD' in m and 'kontrollsiffra' in m: return 'C1-SE2'
    if 'felposition_i_7111' in m: return 'C2-7111-CONTRL'
    if '217=Z02' in m: return 'C2-Z02-MOTTAG'
    if 'Gemener godtas' in m: return 'C2-GEMEN'
    if 'Extra X-innehåll' in m: return 'C2-X1131'
    if 'L654Q' in m: return 'C2-L654Q'
    if 'Z10M' in m and ('06:00' in m or 'kl 06' in m or 'mätarnummer' in m or 'MG = Z02' in m): return 'C2-Z10M'
    if i=='V17-Z10M-36': return 'C2-Z10M'
    if i=='Z08-H-SEND-DATE': return 'C2-SANDFRIST'
    if 'Z09B' in m or 'SQL-spärr' in m or 'one_calendar_month' in m: return 'C2-Z09B'
    if 'katalogen' in m.lower() and ('spärr' in m or 'sändning' in m or 'Sänddag' in m or 'bara i katalogen' in m) or 'retroaktivt' in m or 'Sänddag' in m: return 'C2-SANDFRIST'
    if any(k in m for k in ['kodens enda fel','värdelistekontroll','produktkontrollen','Z04 godtar','mättrippel','L641 utan Q','L641Q/Z04/Z31','Motstridig upprepad','kodkontroll Z31/Z32']): return 'C2-217-254-KOD'
    return None

def fcl(d,p):
    m=d['motivering']; k=d['kodstalle']; i=d['id']
    if i in ('V43-KALLRANG','V43-REQUEST-SOURCE'): return 'F-VILLKOR'
    if 'E74' in m and 'byggare' in m: return 'F-E74'
    if 'S07-byggare' in m or 'S07 manual_review' in m: return 'F-S07'
    if 'Registerkod' in m: return 'F-REGKOD'
    if 'används inte i' in m and 'negativ APERAK 42' in m: return 'F-OANVANT-X'
    if '4343' in m: return 'F-313'
    if '311 kastar' in m or 'Saknad 311' in m: return 'F-311'
    if 'Suffixet' in m or 'Rollen i 311' in m: return 'F-311-BPI'
    if 'version' in m.lower() and ('312' in m or 'ediel_guide_resolution_missing' in m): return 'F-312'
    if 'dokumentkod' in m or 'utilts_profile_not_found' in m: return 'F-202'
    if 'Skede prövas' in m: return 'F-502'
    if 'roll-NAD godtas' in m or 'Ogiltig roll ger' in m: return 'F-509'
    if 'Saknad 223' in m: return 'F-223'
    if 'är R men saknad CCI' in m: return 'F-254-513'
    if 'otillåten produktkod' in m: return 'F-506'
    if 'utiltsTimeSeriesProductCatalogue' in k: return 'F-PRODKATALOG'
    if 'PIA' in m or '511a–e' in m: return 'F-511'
    if 'enhetskod' in m: return 'F-264'
    if 'aggregerat värde' in m or 'Saknad 516' in m: return 'F-516-AGG'
    if 'tolv framtida' in m or 'Antalskontroll' in m: return 'F-E87'
    if '999' in m: return 'F-SG5-999'
    if 'lib/ediel/utilts.ts:4' in k: return 'F-E73-BYGG'
    if 'E10 för okänd' in m: return 'F-E10'
    if 'DOC' in m and 'SVK' in m: return 'F-A503'
    if 'E29' in m and 'genereras inte' in m: return 'F-ERR-531'
    if 'E16' in m or 'kodvalet är ofullständigt' in m: return 'F-ERR-531'
    if 'UTILTS-ERR får' in m or 'mottagen ERR' in m: return 'F-ERR-MOTTAG'
    if 'villkor' in m.lower() or '530a' in m or 'branch_condition' in m or 'dependent_condition' in m: return 'F-VILLKOR'
    if 'LOC+175' in m: return 'F-E73-BYGG'
    return None

out=[]
for a in ['C1','C2','F']:
    M,U=load(a)
    for d in U:
        if d['utfall'] not in BAD: continue
        p=M[d['id']]
        cl = fcl(d,p) if a=='F' else c1c2(a,d,p)
        out.append((d['id'],a,cl,d['utfall'],p['sakerhet']))
json.dump(out,open('<JMF>/fp/v3/members.json','w'),ensure_ascii=False)
c=collections.Counter((x[2],x[1]) for x in out)
for k,v in sorted(c.items(),key=lambda x:str(x[0])): print(v,k)
print('unassigned',[x for x in out if x[2] is None][:30])
