"""De automatiska kontrollerna i omgång 21 (v56). Anropas av bygg_v56.py efter rättelserna.

Kopia av ../regelmatris-v55/v55_kontroller.py med tre ändringar: n07_en_period_per_rad godtar områdesprövningen för anvisad
leverantör i perioden till och med 2027-06-30 (ägarbeslut Ä12), tackning_fran_2027_04_01 känner 27.A-motsvarigheter som v56 anger
(D-5), och varje_andring_har_post gäller också andringar_v56. Kontrollerna för omgång 21 står sist (kontroller_v56).
"""
import csv
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict

from v55_gemensamt import *  # noqa: F401,F403
import v55_granskning
import v56_rattelser


def kor(R):
    N07_REFKOLUMNER = R.get('N07_REFKOLUMNER')
    SKYDDAD_NIVA = R.get('SKYDDAD_NIVA')
    SKYDDSTERM = R.get('SKYDDSTERM')
    SUFFIX = R.get('SUFFIX')
    annan_roll_provfall = R.get('annan_roll_provfall')
    eget_fonster = R.get('eget_fonster')
    f = R.get('f')
    flyttade = R.get('flyttade')
    grupp_id = R.get('grupp_id')
    i = R.get('i')
    k = R.get('k')
    kol = R.get('kol')
    kraver_e2se6a = R.get('kraver_e2se6a')
    kraver_s17_energidelning = R.get('kraver_s17_energidelning')
    logg = R.get('logg')  # v55:s och v56:s ändringsposter tillsammans
    logg_v56 = R.get('logg_v56')
    MOTSVARIGHET_V56 = R.get('MOTSVARIGHET_V56') or {}
    m = R.get('m')
    motsvarighet = R.get('motsvarighet')
    n = R.get('n')
    n07_delade = R.get('n07_delade')
    n14_bara_juli = R.get('n14_bara_juli')
    namn = R.get('namn')
    ny = R.get('ny')
    p = R.get('p')
    period = R.get('period')
    r = R.get('r')
    rad_id = R.get('rad_id')
    rader = R.get('rader')
    ref = R.get('ref')
    rolltext = R.get('rolltext')
    s = R.get('s')
    t = R.get('t')
    texter = R.get('texter')
    u = R.get('u')
    ut = R.get('ut')
    utanfor = R.get('utanfor')
    utanfor_nya = R.get('utanfor_nya')
    v = R.get('v')
    x = R.get('x')

    # ---------------- Kontroller ----------------
    kontroller = OrderedDict()

    def kontroll(namn, beskrivning, traffar):
        kontroller[namn] = (beskrivning, traffar)

    per_id = {p['id']: p for p in ut}

    kontroll('inga_omojliga_intervall', 'giltig_fran och giltig_till är ifyllda och giltig_fran > giltig_till',
             [p['id'] for p in ut if p['giltig_fran'] and p['giltig_till'] and p['giltig_fran'] > p['giltig_till']])
    kontroll('inga_26A_utan_slutdatum', 'utgava = "26.A r4" och giltig_till är inte 2027-03-31 eller tidigare',
             [p['id'] for p in ut if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    kontroll('e2se6a_och_s17_utan_slutdatum',
             'regeltexten kräver E2SE6A, eller S17 vid energidelning, utan att nämna övergången, och giltig_till är inte 2027-04-14 eller tidigare',
             [p['id'] for p in ut if (kraver_e2se6a(p) or kraver_s17_energidelning(p))
              and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')])
    kontroll('radens_eget_fonster', 'radens gren eller situation anger 2027-01-01–2027-03-31 men datumfälten säger något annat',
             [p['id'] for p in ut if eget_fonster(p) and (p['giltig_fran'], p['giltig_till']) != eget_fonster(p)])

    def ingen_kontroll(p):
        t = radtext(p)
        return bool(re.search(r'ingen kontroll', t, re.I)) and positiv_41_42(t)

    kontroll('ingen_kontroll_och_erc_41_42', 'raden säger "ingen kontroll" och kräver samtidigt ERC 41/42 (inte negerat)',
             [p['id'] for p in ut if ingen_kontroll(p)])

    def meningar(t):
        return {' '.join(s.split()) for s in re.split(r'(?<=[.!?])\s+|\n', t or '') if len(s.strip()) >= 25}

    motsagelser = set()
    for post in logg.poster:
        if not post['falt'].startswith('kolumner.') or not isinstance(post['fore'], str) or post['rad_id'] not in per_id:
            continue
        borttagna = meningar(post['fore']) - meningar(post['efter'])
        p = per_id[post['rad_id']]
        regeltext = ' '.join(' '.join(p[f].split()) for f in TEXTFALT)
        if any(s in regeltext for s in borttagna):
            motsagelser.add(p['id'])
    for p in ut:
        alla = radtext(p)
        if '{felposition_i_7111}' in alla and '242_SAKNAS_I_FÖRSTA_7110' in alla:
            motsagelser.add(p['id'])
    kontroll('kolumn_och_regel_samstammiga', 'ett utfall som rättats i en kolumn står kvar i regel, förväntat beteende eller testfall',
             sorted(motsagelser))
    raknare = Counter(p['id'] for p in ut) + Counter(u['id'] for u in utanfor)
    kontroll('unika_id', 'samma id förekommer mer än en gång i regler_v56 och arkivet tillsammans',
             sorted(i for i, n in raknare.items() if n > 1))

    kalla_kategori = Counter()
    endast_grund = []

    def har_kalla(p):
        dok, sida, cit, grund = (str(p[f]).strip() for f in ('kalla_dokument', 'kalla_sida', 'kalla_citat', 'sakerhet_grund'))
        kat = p['kallkategori']
        kalla_kategori[(p['sakerhet'], kat)] += 1
        if kat == 'gridex' and not dok and p['sakerhet'] not in ('INFO', 'PROV'):
            endast_grund.append(p['id'])
        if p['sakerhet'] in ('KÄLLA', 'HÄRLEDD'):
            return bool(dok and sida and cit) and kat == 'extern'
        if kat not in ('extern', 'gridex', 'beslut', 'lucka'):
            return False
        if kat != {'BESLUT': 'beslut', 'LUCKA': 'lucka', 'GRIDEX': 'gridex'}.get(p['sakerhet'], kat):
            return False
        return bool(dok and cit) or bool(grund)

    kontroll('varje_rad_har_kalla', 'KÄLLA/HÄRLEDD utan dokument, sida och citat; rad utan kallkategori; eller rad utan både extern '
             'källa (dokument och citat) och sakerhet_grund. Rader med bara sakerhet_grund ingår och har kategorin gridex, beslut eller lucka',
             [p['id'] for p in ut if not har_kalla(p)])
    kontroll('giltig_till_ej_null', 'giltig_fran eller giltig_till är null (ska vara tom sträng)',
             [p['id'] for p in ut if p['giltig_fran'] is None or p['giltig_till'] is None])
    kontroll('inga_utanfor_i_exporten', 'rad med sakerhet UTANFÖR i regler_v56',
             [p['id'] for p in ut if p['sakerhet'] == 'UTANFÖR'])
    andrade = {post['rad_id'] for post in logg.poster}
    andrade_v56 = {post['rad_id']: set() for post in logg_v56.poster}
    for post in logg_v56.poster:
        andrade_v56[post['rad_id']].add(post['fynd_id'])
    kontroll('varje_andring_har_post', 'rad med andringar_v55 men utan ändringspost, eller rad vars andringar_v56 inte stämmer med '
             'ändringsposterna i ANDRINGAR_v56.tsv',
             [p['id'] for p in ut + utanfor if p['andringar_v55'] and p['id'] not in andrade]
             + [p['id'] for p in ut if set(p['andringar_v56']) != andrade_v56.get(p['id'], set())])
    kontroll('varje_post_har_kalla_och_fynd', 'ändringspost utan källa, citat, motiv eller fynd-id',
             [post['rad_id'] for post in logg.poster if not all(post[f] for f in ('kalla', 'citat', 'motiv', 'fynd_id'))])

    # Sistahand och S19: alla regelrader (INFO och PROV undantagna, prov använder medvetet fel kod) och all text utom källhänvisningar.
    ID_ELLER_KALLA = re.compile(r'^(Käll|Officiell|Kompletterande|Återanvänd|Saknas|.*-ID$|.*ID$)', re.I)
    NEG = re.compile(r'\b(ingen|inte|ej|aldrig|utan|fel)\b', re.I)
    # Krav på avvisning: "bör/ska avvisa" och också fristående "avvisa", "avvisas" och "avvisar" (granskningen av PR #1338).
    SH_KRAV = re.compile(r'\b(?:bör|ska|skall)\s+(?:\w+\s+){0,2}avvisa\w*|\bavvisa[sr]?\b', re.I)
    # Avvisning av annat skäl än sistahandsrollen (sekvensfel i fält 314 avvisar hela meddelandet) räknas inte.
    SH_ANNAT_SKAL = re.compile(r'sekvensfel', re.I)
    AVV_NEG = re.compile(r'\b(?:ingen|inte|ej|aldrig)\s+(?:\w+\s+){0,2}avvis\w*|\bavvis\w*\s+(?:\w+\s+)?(?:inte|ej|aldrig)\b'
                         r'|utan avvisning', re.I)
    SH_DATUM = re.compile(r'2027-07-01|1 juli|juli 2027|efter juni|från juli', re.I)
    S19_KRAV = re.compile(r'(använd\w*|ange\w*|sänd\w*|bygg\w*|kräver|ska vara|CAV\+)\s*[^.]{0,30}\bS19\b'
                          r'|\bS19\b[^.]{0,30}\b(används|krävs|ska användas)\b', re.I)
    S19_DATUM = re.compile(r'2027-04-01|1 april|april 2027|27\.A|27-A|P27|från april|E2SE7A|aprilgränsen', re.I)

    def satser(p):
        texter = [p['regel'], p['forvantat_beteende'], p['testfall']]
        texter += [str(v) for k, v in (p.get('kolumner') or {}).items() if not ID_ELLER_KALLA.match(k)]
        for t in texter:
            for s in re.split(r'(?<=[.;!?])\s+|\n| · | \| | ⇒ ', t):
                yield s

    def bryter(p, krav, datum, grans):
        if p['sakerhet'] in ('INFO', 'PROV') or (p['giltig_fran'] and p['giltig_fran'] >= grans):
            return False
        return any(krav.search(s) and not datum.search(s) and not NEG.search(s) for s in satser(p))

    def bryter_sistahand(p):
        # PROV ingår: ett prov som förväntar sistahandsavvisning före 2027-07-01 prövar fel period. INFO undantas.
        if p['sakerhet'] == 'INFO' or (p['giltig_fran'] and p['giltig_fran'] >= '2027-07-01'):
            return False
        ss = list(satser(p))
        if not any(re.search('sistahand', x, re.I) for x in ss):
            return False
        return any(SH_KRAV.search(x) and not SH_DATUM.search(x) and not AVV_NEG.search(x) and not SH_ANNAT_SKAL.search(x)
                   for x in ss)

    kontroll('sistahand_fore_2027_07_01', 'rad om sistahand (INFO undantagen) där någon mening kräver avvisning ("bör/ska avvisa", '
             '"avvisa", "avvisas", "avvisar") utan att avvisningen är negerad, daterad från 2027-07-01 eller gäller sekvensfel, och '
             'raden gäller före 2027-07-01',
             [p['id'] for p in ut if bryter_sistahand(p)])
    kontroll('s19_fore_2027_04_01', 'regelrad som kräver S19 (i någon text) och gäller före 2027-04-01',
             [p['id'] for p in ut if bryter(p, S19_KRAV, S19_DATUM, '2027-04-01')])
    flyttade_ids = {u['id'] for u in utanfor}
    id_rx_alla = re.compile(r'(?<![\w-])(' + '|'.join(re.escape(i) for i in sorted(flyttade, key=len, reverse=True)) + r')(?![\w-])')

    def omarkerad_hanvisning(p):
        ref = set()
        for s in SUFFIX:
            if p['id'].endswith(s) and p['id'][:-len(s)] in flyttade:
                ref.add(p['id'][:-len(s)])
        texter = [p['regel'], p['forvantat_beteende'], p['testfall'], p['provar_regel'], p['befintligt_id']]
        texter += [str(v) for v in (p.get('kolumner') or {}).values()]
        for t in texter:
            for m in id_rx_alla.finditer(t):
                if m.group(1) != p['id']:
                    ref.add(m.group(1))
        return [r for r in ref if r not in p['sakerhet_grund']] or (p['provar_regel'] in flyttade_ids)

    kontroll('hanvisning_till_flyttad_rad', 'rad hänvisar till en rad i UTANFÖR utan att hänvisningen är märkt, eller prov kopplat till en sådan rad',
             [p['id'] for p in ut if omarkerad_hanvisning(p)])
    def blandad_period(rad_id, period):
        """Sant om en delad rad beskriver den andra perioden i något fält, eller om utfallskolumnerna motsäger texten."""
        p = per_id[rad_id]
        texter = [p['regel'], p['forvantat_beteende'], p['testfall']]
        texter += [str(v) for k, v in p['kolumner'].items() if 'kolumner.' + k not in N07_REFKOLUMNER]
        alla = ' '.join(texter)
        kol = p['kolumner']
        if period == 'A':
            # Ägarbeslut 2026-12-10 (Ä12): områdesprövningen av fält 260 för anvisad leverantör (ERC 42 med A904 260) gäller också
            # till och med 2027-06-30. Perioden får därför nämna den prövningen, och att sistahandsrollen prövas "först från
            # 2027-07-01", men inte sistahandsprövningen själv eller "bör avvisas".
            ä12 = 'mottagaren är anvisad leverantör' in alla and 'Ä12' in alla
            if re.search(r'(?<!först )från 2027-07-01|bör avvisas|prövas mot fält 260|där mottagaren är sistahandsleverantör', alla):
                return True
            if 'ERC 42 med A904 260' in alla and not ä12:
                return True
            return 'ERC' in kol and kol['ERC'] != '100' and not (kol['ERC'] == '42' and ä12)
        if re.search(r'till och med 2027-06-30|tas alltid emot och behandlas;|A904 223|Gällande 26\.A r4|E2SE6A', alla):
            return True
        if 'ERC' in kol and kol['ERC'] != '42':
            return True
        if 'Guideutgåva' in kol and kol['Guideutgåva'] not in ('P27', 'HB'):
            return True
        return bool(re.search(r'ERC 42', alla)) and 'ERC' in kol and kol['ERC'] == '100'

    delade = []
    for i, (typ, ny) in n07_delade.items():
        if typ == 'A':
            delade += [(i, 'A'), (ny['id'], 'B')]
        else:
            delade.append((i, 'B'))
    delade += [(i, 'B') for i in n14_bara_juli]
    kontroll('n07_en_period_per_rad', 'en delad N07-rad, Svk5 eller en N14-rad från 2027-07-01 beskriver den andra perioden i något fält, '
             'eller utfallskolumnerna (ERC, guideutgåva) motsäger texten (källhänvisningar undantagna)',
             [i for i, period in delade if blandad_period(i, period)])
    kontroll('profil_e2se6a_efter_overgang', 'rad som gäller efter 2027-04-14 men anger bara profilen E2SE6A (kolumnen Profil eller "Profil: E2SE6A")',
             [p['id'] for p in ut if not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')
              and (p['kolumner'].get('Profil') == 'E2SE6A' or any(re.search(r'Profil: E2SE6A(?! till)', p[f]) for f in TEXTFALT))])
    # Oberoende av övergångsundantaget i rättelserna: ett guideexempel ur 26.A med E2SE6A slutar senast 2027-04-14.
    kontroll('p26_exempel_e2se6a_slutar', 'regelrad (INFO undantagen) med Exempel-ID ur 26.A och E2SE6A i regeltexten som saknar '
             'slutdatum eller gäller efter 2027-04-14',
             [p['id'] for p in ut if p['sakerhet'] != 'INFO' and str(p['kolumner'].get('Exempel-ID', '')).startswith('P26')
              and 'E2SE6A' in p['regel'] and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')])
    kontroll('a904_260_enhetlig', 'rad med det tillfälliga valet A904 223 för kontrollen av fält 260 (ska vara A904 260 enligt Svk5)',
             [p['id'] for p in ut if 'A904 223 (härledd' in json.dumps(p, ensure_ascii=False)])
    kvar_familj = {grupp_id(p['id']) for p in ut if p['id'] in rader}

    def oskyddad_flytt(u):
        if u['sakerhet_fore'] in SKYDDAD_NIVA:
            return True
        if SKYDDSTERM.search(rolltext(u)) and (u.get('kolumner') or {}).get('Prov-ID') not in annan_roll_provfall:
            return True
        return grupp_id(u['id']) in kvar_familj

    kontroll('flytt_skydd', 'rad flyttad i omgång 20 trots skyddad nivå (GRIDEX, BESLUT, LUCKA), skyddsterm (tillstånd, Z15, Z18, F327, '
             'DGI; inte i provfall som helt gäller nätägaren eller BRP) eller en behållen rad i samma familj (huvudrad och delrader, '
             'eller samma Prov-ID)',
             [u['id'] for u in utanfor_nya if oskyddad_flytt(u)])
    kontroll('tackning_fran_2027_04_01', 'regelrad ur 26.A (slutdatum 2027-03-31) utan 27.A-motsvarighet och utan täckningslucka L-V55-27A-*',
             [p['id'] for p in ut if p['utgava'] == '26.A r4' and p['sakerhet'] not in ('INFO', 'PROV')
              and not (motsvarighet(p['id']) or MOTSVARIGHET_V56.get(p['id']) in per_id)
              and not any(str(x).startswith('L-V55-27A-') for x in p['lucka'])])

    # Steg 5-granskningen: S19-varianten (fliken Marknadsfält energidelning) gäller inte före 2027-04-01.
    kontroll('s19_variant_fore_2027_04_01', 'rad i fliken Marknadsfält energidelning (S19-varianten Z13S, Z14S, Z15S, Z18S), eller '
             'någon av ENERGI-Z14S, V48-B09 och V48-B09-SVAR, som saknar startdatum eller gäller före 2027-04-01',
             [p['id'] for p in ut if (p['flik'] == 'Marknadsfält energidelning' or p['id'] in v55_granskning.S19_OVRIGA)
              and not p['giltig_fran'] >= '2027-04-01'])
    # Bredare än listan ovan (granskare D, D-8): varje regelrad vars meddelande är en S19-variant.
    kontroll('s19_meddelande_fore_2027_04_01', 'regelrad (INFO och PROV undantagna) vars meddelande är Z13S, Z14S, Z15S eller Z18S och '
             'som saknar startdatum eller gäller före 2027-04-01',
             [p['id'] for p in ut if p['sakerhet'] not in ('INFO', 'PROV') and re.fullmatch(r'Z1[3458]S', p['meddelande'])
              and not p['giltig_fran'] >= '2027-04-01'])
    VERSIONSSTRANG = re.compile(r'(?:PRODAT:D:97A|APERAK:D:96A):UN:E2SE6A')
    kontroll('versionsval_26a_efter_overgang', 'regelrad (INFO och PROV undantagna) som gäller efter 2027-04-14 och säger "Välj 26.A r4", '
             '"Gällande 26.A r4 för svensk el", eller har en versionssträng med E2SE6A i förväntat beteende utan att fältet nämner '
             'E2SE7A eller 2027 (granskare D, D-1, D-3 och D-8)',
             [p['id'] for p in ut if p['sakerhet'] not in ('INFO', 'PROV') and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')
              and (re.search(r'Välj 26\.A r4|Gällande 26\.A r4 för svensk el', radtext(p))
                   or (VERSIONSSTRANG.search(p['forvantat_beteende']) and not re.search(r'E2SE7A|2027', p['forvantat_beteende'])))])
    kontroll('utgava_27a_fore_2027_04_01', 'rad med utgava "27.A r1" som saknar startdatum eller gäller före 2027-04-01',
             [p['id'] for p in ut if p['utgava'] == '27.A r1' and not p['giltig_fran'] >= '2027-04-01'])
    kontroll('aktuell_profil_e2se6a_efter_overgang', 'regelrad (INFO och PROV undantagna) som gäller efter 2027-04-14 och anger E2SE6A '
             'som aktuell profil ("Aktuell svensk elprofil E2SE6A", "E2SE6A i aktuell svensk elprofil", "Svensk elprofil E2SE6A" utan period)',
             [p['id'] for p in ut if p['sakerhet'] not in ('INFO', 'PROV') and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')
              and re.search(r'Aktuell svensk elprofil E2SE6A|E2SE6A i aktuell svensk elprofil|[Ss]vensk elprofil E2SE6A(?! till| enligt 26\.A)', radtext(p))])
    kontroll('m1_forbehall_i_alla_falt', 'fält med 242-formatfelet (negativt CONTRL) och ett annat fältavsteg med ERC, utan förbehållet '
             'att syntaxfelet avvisar hela utbytet',
             [p['id'] for p in ut if v55_granskning.m1_saknar_forbehall(p)])
    kontroll('utilts_226_utan_felkod', 'UTILTS-rad för fält 226 som anger felkod för fältet (A904 226), trots att inga kontroller görs '
             'av fältet (U 25.A-5 Bilaga 1, §3.6.12)',
             [p['id'] for p in ut if p['falt'] == '226' and 'UTILTS' in p['meddelande'] and 'A904 226' in radtext(p)])
    kontroll('z04a_260_tackt_fran_2027_04_01', 'fliken PRODAT 27A per undertyp saknar rad för fält 260 i Z04A någon dag från 2027-04-01 '
             '(perioderna ska ansluta utan lucka eller överlapp)',
             [] if [(p['giltig_fran'], p['giltig_till']) for p in ut if p['id'].startswith('P27-PF-Z04A-260')
                    and not p['id'].endswith(('-SVAR', '-LUCKA', '-GRIDEX'))] == [('2027-07-01', ''), ('2027-04-01', '2027-06-30')]
             else ['P27-PF-Z04A-260'])
    # Rader som negationsfiltret i ingen_kontroll_och_erc_41_42 undantar: varje omnämnande av ERC 41/42 ska vara ett av de
    # kända förbuden ("får inte ge ERC 41", "utan ERC 41"). Ett nytt slags undantag ger fel i stället för att passera tyst.
    KANT_FORBUD = re.compile(r'(?:får inte ge|utan) ERC 41\b')
    RX_41_42 = re.compile(r'ERC\s*(?:=\s*)?4[12]\b|\b4[12]/(?:\d{3}|<)')
    undantag_41_42 = []
    okanda_undantag = []
    for p in ut:
        t = radtext(p)
        if not re.search(r'ingen kontroll', t, re.I) or not RX_41_42.search(t) or positiv_41_42(t):
            continue
        undantag_41_42.append(p['id'])
        if any(not KANT_FORBUD.search(t[max(0, m.start() - 20):m.end()]) for m in RX_41_42.finditer(t)):
            okanda_undantag.append(p['id'])
    kontroll('ingen_kontroll_undantag_kanda', 'rad med "ingen kontroll" där ERC 41/42 nämns negerat på annat sätt än de kända förbuden '
             '("får inte ge ERC 41", "utan ERC 41")', okanda_undantag)
    bedomda = {i for i, _, _ in R.get('bedomning_26a')}

    # Diagnostik (inte krav): 26.A-citerade rader utan ID-utgåva och utan slutdatum
    diag_26a = [p['id'] for p in ut if p['utgava'] == '' and p['sakerhet'] not in ('INFO', 'PROV') and not p['giltig_till']
                and re.search(r'26[.-]A|E2SE6A', p['kalla_dokument'] + ' ' + p['kalla_sida'])
                and not re.search(r'27[.-]A|E2SE7A', p['kalla_dokument'] + ' ' + p['kalla_sida'] + ' ' + p['regel'])]

    kontroll('bedomning_26a_fullstandig', 'rad utan 26.A-ID som citerar 26.A och saknar slutdatum men saknar bedömning i '
             'BEDOMNING_26A_v55.tsv, eller bedömd rad som inte längre hör dit', sorted(set(diag_26a) ^ bedomda))

    # ---------------- Kontroller för omgång 21 (v56) ----------------
    kontroller_v56 = []

    def kontroll56(namn, beskrivning, traffar):
        kontroller_v56.append(namn)
        kontroll(namn, beskrivning, traffar)

    def galler_nagon_dag(p, fran, till):
        return (not p['giltig_fran'] or p['giltig_fran'] <= till) and (not p['giltig_till'] or p['giltig_till'] >= fran)

    # Ä12: ingen rad (INFO undantagen) som gäller någon dag 2027-04-01–2027-06-30 säger att Z04A "tas alltid emot".
    ALLTID = re.compile(r'tas alltid emot|alltid tas emot|Rollbristen i 260 ger ingen avvisning')
    kontroll56('z04a_alltid_emot_april_juni', 'rad (INFO undantagen) som gäller någon dag 2027-04-01–2027-06-30, nämner Z04A och säger '
               'att det "tas alltid emot" eller att rollbristen i 260 inte ger avvisning (ägarbeslut Ä12: fält 260 prövas för anvisad '
               'leverantör även april–juni 2027)',
               [p['id'] for p in ut if p['sakerhet'] != 'INFO' and galler_nagon_dag(p, '2027-04-01', '2027-06-30')
                and 'Z04A' in radtext(p) and ALLTID.search(radtext(p))])
    # Ä12: varje delad rad för perioden till och med 2027-06-30 (N07 och Svk5) anger områdesprövningen för anvisad leverantör.
    a_delar = [i for i, (typ, _) in n07_delade.items() if typ == 'A']
    kontroll56('z04a_260_anvisad_april_juni', 'delad N07-rad eller Svk5 för perioden till och med 2027-06-30 som inte anger att fält '
               '260 prövas mot områden där mottagaren är anvisad leverantör, med ERC 42 och A904 260 (Ä12)',
               [i for i in a_delar if not ('mottagaren är anvisad leverantör' in radtext(per_id[i]) and 'ERC 42' in radtext(per_id[i])
                                           and 'A904 260' in radtext(per_id[i]))] + ([] if len(a_delar) == 7 else ['antal: %d' % len(a_delar)]))
    kontroll56('b4_grund_enligt_a12', 'sakerhet_grund säger "fält 260 från 2027-07-01" (beslut B4) utan att nämna ändringen 2026-12-10 (Ä12)',
               [p['id'] for p in ut if 'fält 260 från 2027-07-01' in p['sakerhet_grund'] and 'Ä12' not in p['sakerhet_grund']])
    # Ä4 och samma slags fel: en regelrad som gäller både 2027-06-30 och 2027-07-01 och beskriver båda perioderna i samma rad.
    KANDA_BLANDADE = {
        'FK-P27-PF-Z04A-260': 'fältkatalogens rad anger båda rollerna med datum och prov per period (TF2)',
        'E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR': 'Ä3: delas mot lagtexten, som inte finns i repot',
    }
    blandade = [p['id'] for p in ut if p['sakerhet'] != 'INFO' and galler_nagon_dag(p, '2027-06-30', '2027-06-30')
                and galler_nagon_dag(p, '2027-07-01', '2027-07-01') and re.search(r'till och med 2027-06-30', radtext(p))
                and re.search(r'[Ff]rån 2027-07-01', radtext(p))]
    kontroll56('blandade_perioder_juli_2027', 'regelrad (INFO undantagen) som gäller både 2027-06-30 och 2027-07-01 och beskriver '
               'perioden till och med 2027-06-30 och perioden från 2027-07-01 i samma rad (Ä4), utom de kända: '
               + '; '.join('%s (%s)' % kv for kv in KANDA_BLANDADE.items()),
               sorted(set(blandade) ^ set(KANDA_BLANDADE)))
    bilat = [(p['giltig_fran'], p['giltig_till']) for p in ut if p['id'].startswith('Z04A-BILAT-CLARIFICATION')]
    kontroll56('z04a_bilat_clarification_delad', 'Z04A-BILAT-CLARIFICATION ska vara två rader som ansluter: till och med 2027-06-30 och '
               'från 2027-07-01 (Ä4)', [] if bilat == [('', '2027-06-30'), ('2027-07-01', '')] else ['Z04A-BILAT-CLARIFICATION'])
    kontroll56('utilts_313_saknas_ej_fel', 'fältkatalogens UTILTS-rad för fält 313 (BGM/4343) som säger att saknat fält ger negativt '
               'APERAK (T 24.A r7 §2.2 s. 18: en utelämnad begäran om APERAK är inget fel; 6B-01)',
               [p['id'] for p in ut if p['id'].startswith('FK-U-') and 'Saknas: negativt APERAK, A902=41, A904 313' in radtext(p)])
    kontroll56('utilts_citat_avser_faltet', 'fältkatalogens UTILTS-rad för fält 502 vars citat gäller fält 202, eller rad vars hela '
               'citat är det avhuggna utdraget med UNH/S009-element utan fältnummer och raden gäller fält 312 (6B-02, 6B-03)',
               [p['id'] for p in ut if (p['id'].startswith('FK-U-') and str(p['falt']) == '502'
                                        and p['kalla_citat'].startswith('BGM/C002/1001 202'))
                or (p['kalla_citat'] == v56_rattelser.CITAT_312_AVHUGGET and v56_rattelser.galler_312(p))])

    KODLISTOR = {'FK-U-F-057-1-08/': 'E17, E18, E19, E20', 'FK-U-F-059-2-08/': 'E26, E27, E28'}
    kodrader = [p for p in ut if any(p['id'].startswith(k) for k in KODLISTOR)]
    kontroll56('utilts_kodlista_513_309', 'fältkatalogens rad för fält 513 (FK-U-F-057-1-08/*) eller 309 (FK-U-F-059-2-08/*) som '
               'saknar kodlistan ur Bilaga 1 (E17–E20 s. 127, E26–E28 s. 128) i Tillåtna kodvärden och Kontroll vid mottagning, '
               'eller säger "Ingen kodkontroll" (6B-04, 6B-05)',
               [p['id'] for p in kodrader if any(
                   KODLISTOR[k] not in str(p['kolumner'].get(kol, '')) for k in KODLISTOR if p['id'].startswith(k)
                   for kol in ('Tillåtna kodvärden', 'Kontroll vid mottagning')) or 'Ingen kodkontroll' in radtext(p)]
               + ([] if len(kodrader) == 6 else ['antal: %d' % len(kodrader)]))

    alla_ok = all(not t for _, t in kontroller.values())
    if not alla_ok:
        for namn, (_, traff) in kontroller.items():
            print('kontroll', namn, 'OK' if not traff else 'FEL %d: %s' % (len(traff), ', '.join(traff[:15])))
        print('FEL: minst en kontroll misslyckades. Ingenting har skrivits.', file=sys.stderr)
        return None

    return dict(locals())
