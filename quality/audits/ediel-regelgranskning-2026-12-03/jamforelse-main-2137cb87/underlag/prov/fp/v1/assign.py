import sys,random; sys.path.insert(0,'.')
from load import *
C={}  # id -> (omrade, kluster, nytt, skal)
def put(ids,X,k,nytt='',skal=''):
    for i in ids:
        assert i not in C, i
        C[i]=(X,k,nytt,skal)
data={X:load(X) for X in 'AEG'}
bad={X:{u['id']:u for u in data[X][1] if u['utfall'] in BAD} for X in 'AEG'}
M={X:data[X][0] for X in 'AEG'}
# ---------- A
put(['T-05','V36-AK-T-UNB-DUP','V35-AK-T-UNB-DUP','RA-02','V44-ST-F15','BP-06','CONTRL-SÄND-NÄR','RA-03'],'A','A-UNB-DUBBLETT')
put(['CONTRL-TRANSPORT'],'A','A-SMIME-KVITTENS')
put(['FK-ENV-UNB-S001-0001','FK-ENV-UNB-S001-0002','ENV-UNB-S001-0001','ENV-UNB-S001-0002','FK-ENV-UNB-S002-0004','FK-ENV-UNB-S002-0007','FK-ENV-UNB-S003-0010','FK-ENV-UNB-S003-0007','FK-ENV-UNB-0020','FK-ENV-UNB-0026','V36-AK-T-FORMAT','V35-AK-T-FORMAT'],'A','A-UNB-ELEMENT')
put(['ENV-LEX-NUMBER','VW-06-LUCKA','K15-K01','FK-ENV-UNT-0074','FK-ENV-UNZ-0036','V36-AK-T-NUM-ZERO','V35-AK-T-NUM-ZERO'],'A','A-NUM-NOLLOR')
put(['T-08','T-27','VW-06'],'A','A-BLANK-CRLF')
put(['ENV-UNB-S002-0008','ENV-UNB-S003-0014','FK-ENV-UNB-S002-0008','FK-ENV-UNB-S003-0014'],'A','A-UTILTS-SUBADRESS')
put(['ENV-UNB-0035','T-07','RW-02','RW-02-LUCKA'],'A','A-TESTFLAGGA-KORR')
put(['T-15','BP-11','RW-03'],'A','A-SMTP-FROM')
put(['ENV-UNH-CONTRL'],'A','A-CONTRL-UNH')
put(['CERT-CACHE','CERT-CRL-PUBLICERING'],'A','A-CRL-HAMTNING')
put(['CERT-POLICIES','CERT-CP-OID','CERT-PUBLIC-KEY'],'A','A-CERT-POLICY')
put(['T-34','KRAV-B6C5856','TD-03','GT7-06','FW-03'],'A','A-KVITTENSKLOCKOR')
put(['CONTRL-UNB-0026'],'A','A-CONTRL-0026')
put(['CERT-SERIAL'],'A','A-CERT-SERIAL')
put(['ENV-UNH-S009-0057','V31-WIRE-K02'],'A','27A-GLOBAL')
# ---------- E
put(['AP-PRODAT-A903','V31-AK-A903-100','V31-AK-A903-102','V31-AK-A903-104','V31-AK-A903-105','V31-AK-A903-106','V31-AK-A903-107','V31-AK-A903-108','V31-AK-A903-110','V32-AK-APP-27-HEADER','V31-AK-Z15V-HEAD','V31-AK-Z15VH-HEAD','V31-AK-Z15C-HEAD','V31-AK-Z18V-HEAD','V32-AK-APP-F202-NOSUPPORT','V32-AK-APP-REVISION','V32-AC-A903-106','V31-AC-A903-106','V31-AK-A-HEAD-207','P-K-123-1-02'],'E','E-A903-KODER')
put(['WD-17','WD-17-SVAR','RW-08','RW-08-LUCKA','RW-08-SVAR','P-K-122-1-13','V32-AF-208','V31-AF-F208','V31-AK-A208-WRONG','V31-AK-A-HEAD-208','V32-AK-APP-WRONG-ACTOR'],'E','E-FEL-MOTTAGARE-208')
put(['FK-AP-PRODAT-A205','AP-PRODAT-A205','PA-205','V32-AF-A03','V31-AF-A03'],'E','E-DTM137-SOMMARTID')
put(['P-K-122-1-08','V31-AF-F205','V31-AK-A-HEAD-205'],'E','E-F205-FRAMTID')
put(['AP-UTILTS-A503','U-F-108-1-09/APERAK','U-DE-115-29'],'E','E-UTILTS-DOC-SVK')
put(['AP-UTILTS-A509','U-F-109-1-05/APERAK'],'E','E-UTILTS-A509-ROLL')
put(['V31-AK-Z15V-227-42','V31-AK-Z15VH-227-42','V31-AK-Z15C-227-42','V31-AK-Z18V-227-42'],'E','E-A905-KUNDID')
put(['V31-AK-A-F313-MISSING','V32-AK-APP-F313'],'E','E-F313-UTELAMNAD')
put(['P-K-125-1-05'],'E','E-Z10-224-225')
put(['P-S-097-SG4'],'E','E-DUBBLETT-SG4')
put(['AB-H10-AI','AB-H10-BI','AB-D21-BI','AI14-REGEL-AVGRÄNSNING'],'E','E-AI-HUVUD-SEMIKOLON')
put(['AB-D12-AI','AB-D13-AI','AB-D14-AI','AB-D15-AI','AB-D16-AI','AB-D17-AI','AI14-AI-N-D12','AI14-AI-N-D13','AI14-AI-N-D15','AI14-AI-N-D16','AI14-AI-N-D17','R-ALLM-X-095','R-ALLM-X-096','R-ALLM-X-097','R-ALLM-X-098','R-Z01-X-005','R-PRODAT-X-506'],'E','E-AI-NATFALT',
    'UTANFÖR-ANM','Nätföretagets sändkrav för AI-detalj 12–17 (”obligatoriskt från nätföretag”); AI 14.A.3 kräver ingen avvisning hos elhandlaren. Inte fel i Gridex; ev. robusthetsförslag.')
put(['AB-D06-BI','AI14-BI-N-D06','AI14-REGEL-NÄTSTRUKTUR'],'E','E-BI-D06',
    'UTANFÖR-ANM','BI skapas av nätföretaget; detalj 6 är nätets sändkrav och ingen mottagarkontroll krävs av elhandlaren. Inte fel i Gridex.')
put(['U-K-124-1-08','U-K-126-1-15','U-K-128-1-21'],'E','E-UTILTS-KODLISTOR')
put(['V46-SV-ANKOMST-APERAK'],'E','G-BEVAKNING-PATAL')
put(['BD-03-LUCKA'],'E','G-Z04L-24H','UTANFÖR-ANM','Sändfristen för Z04L är nätföretagets; Gridex del (bevakning) prövas i E23-GRIDEX/Svk38-GRIDEX och APERAK 30 min finns.')
put(['V32-S-01-LUCKA'],'E','G-SISTAHAND')
put(['V22-C-K10-SVAR','P-DE-099-16','V31-AF-F312'],'E','27A-GLOBAL')
a05=[i for i in bad['E'] if M['E'][i]['flik']=='Allmän APERAK 05B']+['T-33','WD-10','WD-11','WD-12','WD-13','WD-14','WD-16','Ö-05']
put(a05,'E','E-ALLMAN-APERAK-05B','UTANFÖR-ANM','Allmän APERAK för DELFOR/MSCONS (A 05.B.5) ligger utanför Gridex avgränsning DDQ/DGI enligt uppdraget.')
# ---------- G
s19=[i for i in bad['G'] if M['G'][i]['flik']=='PRODAT 27A per undertyp' and 'med S19 (energidelning 27.A)' in bad['G'][i]['motivering']]
put(s19+['MSG-P27-Z13S','MSG-P27-Z14S','MSG-P27-Z15S','MSG-P27-Z18S','V29-S19-K02','PV-004','PV-005','PV-011','Svk19','Svk20','Q16','V12'],'G','G-S19-ENERGIDELNING-PRODAT')
put(['ED-ANM-01','ED-ANM-02','ED-ANM-03','ED-ANM-04','ED-ANM-05','N27-05','R-ALLM-X-007'],'G','G-ENERGIDELNING-ANMALAN')
put(['P27-PF-Z04A-260','P27-PF-Z04A-260-LUCKA','P27-PF-Z04A-260-SVAR','Svk5','V14'],'G','G-SISTAHAND')
put(['E23-GRIDEX','Svk38-GRIDEX','V46-I02','V46-I03','V46-I02-SVAR','V46-I03-SVAR','N27-01'],'G','G-Z04L-24H')
put(['E23','Svk38'],'G','G-Z04L-24H','UTANFÖR-ANM','Regeln är nätföretagets sändfrist för Z04L; Gridex del är bevakningen (E23-GRIDEX/Svk38-GRIDEX), som saknas.')
put(['D11','E12','Svk18'],'G','G-Z13-TREVECKOR')
put(['D14','E39','Ei3'],'G','G-BEVAKNING-PATAL')
put(['E40','E46','E45','E18'],'G','G-INTERN-BEVAKNING')
put(['R-UTILTS-531-001'],'G','G-E7-UTILTS-531-ORDNING')
put(['E16'],'G','G-E16-E31T-BPI')
put(['E48'],'G','G-E48-MIME-FILNAMN')
put(['Svk23'],'G','G-SVK23-264A','EJ PRÖVAD','Mottagningsdelen uppfylld: inkommande APERAK/ERR valideras inte på FTX/4441, så 264a avvisas inte (lib/ediel/ack/inboundAckOutcome.ts). Sändningsdelen (264) hör till område F.')
put(['R-PRODAT-X-185','R-PRODAT-X-189','R-PRODAT-X-215','R-PRODAT-X-255','R-PRODAT-X-258','R-PRODAT-X-261','R-UTILTS-X-204','R-UTILTS-X-209'],'G','G-PROVREGISTER')
put(['R-PRODAT-X-198','R-PRODAT-X-200'],'G','G-PROVREGISTER','OK','TGT 6.0.6 §5.1.1: 1.1.1 är frivilligt (Svk40 OK, systemet redan godkänt); att fallet saknas i registret är inget fel.')
put(['V02'],'G','G-26A-REVISION')
put(['V01'],'G','G-V01-MATFORESKRIFT','UTANFÖR-ANM','Valet av mätföreskrift efter mättid styr nätföretagets rapportering av mätvärden; ingen Gridex-kod ska välja föreskrift.')
put(['Svk13','R2-VERSION'],'G','G-UTGANGEN-VERSION')
rest=[i for i in bad['G'] if i not in C]
put(rest,'G','27A-GLOBAL')
# check
for X in 'AEG':
    miss=[i for i in bad[X] if i not in C]; extra=[i for i,v in C.items() if v[0]==X and i not in bad[X]]
    print(X,len(bad[X]),'missing',miss[:10],'extra',extra[:10])
cnt=collections.Counter(v[1] for v in C.values()); print(cnt)
import pickle; pickle.dump(C,open('C.pkl','wb'))
