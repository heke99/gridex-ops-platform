# Mutation check for journeys.cjs: applies one source mutation at a time against the
# running `next dev` (hot reload), expects the matching journey to fail, then restores.
import sys, subprocess, shutil, os
wt=os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..'))
S=os.path.dirname(os.path.abspath(__file__))
muts=[
 ('K02','app/login/actions.ts',"  const next = getSafeNextPath(String(formData.get('next') ?? '/dashboard'))","  const next = getSafeNextPath('/portal')"),
 ('K03','app/(portal-detail)/portal/fakturor/[id]/page.tsx',"paymentDue ? 'Att betala' : 'Fakturabelopp'","'Att betala'"),
 ('K09','app/portal/forbrukning/page.tsx',"month.complete === false ? ' · månaden är inte komplett ännu' : ''","''"),
 ('K10','app/portal/anlaggningar/page.tsx',"Visa anläggningens avtal","Avtal"),
 ('K14','lib/auth/logoutAction.ts',"  await supabase.auth.signOut()\n","  void supabase\n"),
 ('P01','lib/customer-portal/invoiceHistory.ts',"    .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)\n",""),
 ('P10','lib/customer-portal/invoiceHistory.ts',"    .eq('company_id', companyId)\n    .in('customer_id', customerIds)\n",""),
 ('1','app/admin/customers/[id]/page.part-4.tsx',"  const processDecisions = new Map","  await import('@/lib/cis/db').then(db => db.listPartnerExportsByCustomerId(id, { companyId: customerCompanyId, limit: 10 })).catch(() => []);\n  const processDecisions = new Map"),
 ('2','app/admin/customers/[id]/page.part-4.tsx',".filter((row) => row.environment === environment && ",".filter((row) => "),
 ('11','app/admin/customers/[id]/page.part-4.tsx',"          {canReadSupport && !isPlatformAdmin ? (","          {!isPlatformAdmin ? ("),
 ('K15','lib/customer-portal/claim.ts',"Kontrollera uppgifterna eller kontakta kundservice.","Fel."),
]
only=sys.argv[1:] or [m[0] for m in muts]
for id_,f,a,b in muts:
  if id_ not in only: continue
  p=os.path.join(wt,f); orig=open(p).read(); assert a in orig,(id_,a)
  open(p,'w').write(orig.replace(a,b,1))
  try:
    r=subprocess.run(['node',S+'/journeys.cjs',id_],cwd=wt,env={**os.environ,'PLAYWRIGHT_MODULE':os.environ.get('PLAYWRIGHT_MODULE','/opt/node-tools/node_modules/playwright')},capture_output=True,text=True,timeout=900)
    print('MUT',id_,'rc=',r.returncode,r.stdout.strip()[:200],r.stderr.strip()[-300:],flush=True)
  finally:
    open(p,'w').write(orig)
