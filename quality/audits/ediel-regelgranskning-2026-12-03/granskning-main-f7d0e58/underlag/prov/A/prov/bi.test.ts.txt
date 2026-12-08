// Prov: BI-ÄNDRING mot parseAiBiTechnicalFile (WT f7d0e58)
import {writeFileSync} from 'node:fs'
import {parseAiBiTechnicalFile,AI_LIST_FORMAT_VERSION} from '@/lib/ediel/aiListFormat'
it('bi',()=>{
 const h=`BI;12345;Nät AB;21660;Gridex;202612011200;20261201;;;${AI_LIST_FORMAT_VERSION}`
 const row=(d:string[])=>{const c=Array(22).fill('');d.forEach((v,i)=>c[i]=v);return c.join(';')}
 const gsrn='735999260731000007', gsrn2='735999260731000014'
 const cases:Record<string,string[]>={
  korrekt_nytt_id:[row(['TES',gsrn,'9','',gsrn2,'9'])],
  ingen_andring:[row(['TES',gsrn,'9'])],
  nytt_id_utan_kodlista:[row(['TES',gsrn,'9','',gsrn2,''])],
  kodlista_utan_nytt_id:[row(['TES',gsrn,'9','','','9'])],
  ny_kodlista_ogiltig:[row(['TES',gsrn,'9','',gsrn2,'X'])],
  nytt_id_9_ej_gsrn:[row(['TES',gsrn,'9','','ABC','9'])],
  nytt_omrade_lika:[row(['TES',gsrn,'9','TES'])],
  nytt_natforetag_ogiltigt:[row(['TES',gsrn,'9','','','','ABC'])],
  dubblett_anlaggning:[row(['TES',gsrn,'9','XYZ']),row(['TES',gsrn,'9','ABC'])],
  d08_ifyllt:[row(['TES',gsrn,'9','XYZ','','','','Gatan 1'])],
  d03_ogiltig:[row(['TES',gsrn,'7','XYZ'])],
 }
 const o:Record<string,string>={}
 for(const [k,rows] of Object.entries(cases)){try{const r=parseAiBiTechnicalFile([h,...rows].join('\r\n'),'BI');o[k]='GODTAS rows='+r.rows.length}catch(e:any){o[k]='AVVISAS '+e.message}}
 writeFileSync('granskning2/A/prov/bi.out.json',JSON.stringify(o,null,1))
})
