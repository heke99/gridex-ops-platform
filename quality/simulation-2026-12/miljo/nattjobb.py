"""Mäter alla schemalagda jobb lokalt: tid, svar och databasarbete. python3 nattjobb.py <repo> <q.sh> <utfil>"""
import json,sys,subprocess,time,urllib.request,urllib.error
repo,q,ut=sys.argv[1:4];op=urllib.request.build_opener(urllib.request.ProxyHandler({}))
stat=lambda:[float(x) for x in subprocess.run(['bash',q,'-Atc',"select coalesce(sum(calls),0)||','||coalesce(sum(total_exec_time),0) from extensions.pg_stat_statements where query not like '%pg_stat_statements%'"],capture_output=True,text=True).stdout.strip().split(',')]
R=[]
for c in json.load(open(repo+'/vercel.json'))['crons']:
    a=stat();t=time.time()
    try:
        r=op.open(urllib.request.Request('http://127.0.0.1:3000'+c['path'],headers={'authorization':'Bearer pahittad-cron-nyckel-sim'}),timeout=60);s,b=r.status,r.read()
    except urllib.error.HTTPError as e:s,b=e.code,e.read()
    except Exception as e:s,b=str(e)[:40],b''
    ms=round((time.time()-t)*1000);z=stat();R.append(dict(jobb=c['path'],tider=c['schedule'],svar=s,ms=ms,fragor=round(z[0]-a[0]),db_ms=round(z[1]-a[1]),text=b.decode(errors='ignore')[:260]))
    print(s,ms,'ms',R[-1]['fragor'],'frågor',c['path'],R[-1]['text'][:110].replace('\n',' '),flush=True)
json.dump(R,open(ut,'w'),ensure_ascii=False,indent=1)
