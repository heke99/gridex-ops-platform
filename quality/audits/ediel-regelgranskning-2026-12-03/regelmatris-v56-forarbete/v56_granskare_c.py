"""Förarbete till regelmatris v56: rättelser av granskare C:s fynd i omgång 2 av slutgranskningen av v55.

Den låsta v55 (`../regelmatris-v55/`, versions-id regelmatris-v55-omg20-76d5b350e06e) ändras inte. Modulen ska anropas av
nästa matrisbygge (v56) efter dess övriga rättelser och före kontrollerna, med samma radformat och samma ändringslogg
(`v55_gemensamt.Logg`). `prova_v56_granskare_c.py` provar den mot den låsta v55 och skriver ändringsposterna.

Med här: C-1 (sändtext i mottagningsraderna från B-1, och D-5) och C-5:s rest (E2SE6A utan period i facitfälten,
`DGI-PROFILE` med flera). Inte med, eftersom de väntar på ägaren: C-2 (Ä12), C-3 (Ä5) och C-4 (Ä1); se README.md.
"""
import re

FYND_ID = ('V56-C1', 'V56-C5')

# Källcitat. Nycklarna läggs i v55_gemensamt.K (samma form: (källa, citat)) av anroparen via registrera_kallor().
KALLOR = {
    'V56_T14_MOTTAG': ('T 24.A r7 §1.4 s. 4; P 27.A r1 §3.5 s. 99 (rad P27-AP-UNH0057)',
                       'T §1.4 s. 4: "... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en '
                       'övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående '
                       'giltiga anvisningen."; P27-AP-UNH0057: "Ange APERAK:D:96A:UN:E2SE7A i utgående 27.A-profil."'),
    'V56_E2SE6A_PERIOD': ('P 26.A r4 s. 1; P 27.A r1 s. 1 och §2.6 s. 42; T 24.A r7 §1.4 s. 4',
                          'P 27.A r1: "giltig fr o m 1 april 2027"; "Version, fält 312: … E2SE7A (elmarknaden)"; T §1.4 s. 4: "… två '
                          'veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga '
                          'anvisningen."'),
}

# ---------------- C-1 ----------------
MOTTAG_RADER = ('AP-PRODAT-UNH0057-MOTTAG-2027-04-14', 'FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14')
GAMMAL_KOD = re.compile(r'E2SE6A i aktuell profil med APERAK:D:96A:UN\.(?: Profilbytet 1 april 2027 och den tekniska övergången följs '
                        r'separat enligt BD-01 och VD-02\.)?')
NY_KOD = ('Mottaget PRODAT-APERAK med närmast föregående version E2SE6A (APERAK:D:96A:UN:E2SE6A) godtas 2027-04-01–2027-04-14 '
          '(T 24.A r7 §1.4). Sändning sker med E2SE7A (P27-AP-UNH0057).')
NY_KOD_KORT = 'APERAK:D:96A:UN:E2SE6A godtas vid mottagning.'
NY_BYGG ='Ingen sändning i denna rad; sändning från 2027-04-01 följer P27-AP-UNH0057 (E2SE7A).'
SANDLED = re.compile(r'sänt APERAK följer UNH/S009/0057 \(R\); mottaget: ')
MOTIV_C1 = ('V56-C1 (granskare C, C-1, omgång 2 av slutgranskningen av v55): mottagningsdelen av B-1 (riktning "tar emot", '
            '2027-04-01–2027-04-14) hade kvar ursprungsradens sändtext: "E2SE6A i aktuell profil" och en byggregel för sändning med '
            'E2SE6A, fast radens regel säger att sändning sker med E2SE7A från 2027-04-01. Raden beskriver nu bara mottagningen.')
# Samma fel i mottagningsdelen av BYGG-P-02 (N12), hittad av kontrollen mottagningsrad_utan_sandtext.
BYGG_MOTTAG = 'BYGG-P-02-MOTTAG-2027-04-14'
BYGG_GAMMAL = r'Sätt UNH till PRODAT:D:97A:UN:E2SE6A i aktuell profil\.'
BYGG_NY = ('Mottaget PRODAT med UNH PRODAT:D:97A:UN:E2SE6A (närmast föregående version) godtas 2027-04-01–2027-04-14 '
           '(T 24.A r7 §1.4); sändning sker med PRODAT:D:97A:UN:E2SE7A (BYGG-P-02-FRAN-2027-04-01).')
MOTIV_C1_BYGG = ('V56-C1 (samma fel som granskare C:s C-1, utanför C:s lista; hittat av kontrollen mottagningsrad_utan_sandtext): '
                 'mottagningsdelen av BYGG-P-02 (riktning "tar emot", 2027-04-01–2027-04-14) sa "Sätt UNH till PRODAT:D:97A:UN:E2SE6A i '
                 'aktuell profil", fast radens regel säger att sändning sker med E2SE7A från 2027-04-01.')
# D-5: den sändande delen slutar 2027-03-31 och gäller bara 26.A.
SANDRAD = 'FK-AP-PRODAT-UNH0057'
MOTIV_D5 = ('V56-C1 (granskare D, D-5, tas med C-1): raden gäller sändning och mottagning till och med 2027-03-31, alltså bara 26.A r4, '
            'men angav utgåvan "26.A r4 + 27.A r1".')

# ---------------- C-5 ----------------
# Facitfälten (förväntat beteende, testfall) ska återge regelns period när regeltexten nämner profilbytet.
C5_FACIT = {
    'DGI-PROFILE': (r'Använd 23-DGI-PRODAT och E2SE6A enligt 26\.A\.',
                    'Använd 23-DGI-PRODAT och E2SE6A enligt 26.A till och med 2027-03-31; från 2027-04-01 används E2SE7A enligt 27.A.'),
    'P-DE-043-16': (r'Skriv E2SE6A i svensk el enligt 26\.A \(fält 312\)\.',
                    'Skriv E2SE6A i svensk el enligt 26.A (fält 312) till och med 2027-03-31; från 2027-04-01 skrivs E2SE7A.'),
    'P-DE-099-16': (r'Skriv E2SE6A i svensk el enligt 26\.A \(fält 312\)\.',
                    'Skriv E2SE6A i svensk el enligt 26.A (fält 312) till och med 2027-03-31; från 2027-04-01 skrivs E2SE7A.'),
    'Z09B-K-EL-P26': (None, None),  # tillägg efter "Förenlig teknisk variant", se kor()
}
# FT-08 gäller från 2027-04-01 men facit beskrev januari–mars (S17 i E2SE6A). Hittad av kontrollen e2se6a_i_facit_efter_overgang.
FT08 = 'FT-08'
FT08_GAMMAL = r'Energidelning från 1 jan i E2SE6A med S17 och 15 min; S18 används ej; S19 i 27\.A från 1 april\.'
FT08_NY = ('Från 2027-04-01 använder energidelning S19 i E2SE7A (27.A) med 15 min; S17 och S18 används ej vid energidelning '
           '(V48-B09). 2027-01-01–2027-03-31 gällde S17 i E2SE6A enligt P 26.A §2.3.')
MOTIV_FT08 = ('V56-C5 (samma fel som granskare C:s C-5, utanför C:s lista; hittat av kontrollen e2se6a_i_facit_efter_overgang): raden '
              'gäller från 2027-04-01, men regel, förväntat beteende och testfall beskrev först januari–mars 2027 (S17 i E2SE6A). '
              'Texten anger nu radens period först och januari–mars som historik med datum.')
Z09B_TILLAGG = (' (26.A-profilen E2SE6A: sänds till och med 2027-03-31 och tas emot till och med 2027-04-14 enligt T 24.A r7 §1.4; '
                'därefter E2SE7A.)')
MOTIV_C5 = ('V56-C5 (granskare C, C-5, omgång 2 av slutgranskningen av v55): raden saknar slutdatum, och regeltexten anger profilbytet '
            '2027-04-01, men förväntat beteende och testfall angav E2SE6A utan period. Facit återger nu regelns period. Kontrollen '
            'e2se6a_i_facit_efter_overgang fångar samma fel, som v55:s kraver_e2se6a inte såg eftersom den bara läser fältet regel.')

# Ord som visar att E2SE6A står med sin period eller i övergångens sammanhang (inom 200 tecken).
PERIODMARKOR = re.compile(r'2027-03-31|2027-04-14|E2SE7A|övergång|överlapp|föregående|tvåvecko|två veckor|1 april 2027|i januari|2026-',
                          re.I)
E2SE6A_UTAN_PERIOD = re.compile(r'E2SE6A(?! \(till och med| till och med)')


def registrera_kallor(K):
    for nyckel, varde in KALLOR.items():
        K.setdefault(nyckel, varde)


def kor(ut, logg, krav):
    """Tillämpar V56-C1 och V56-C5 på raderna i `ut` (ändras på plats) och loggar varje ändring i `logg`."""
    per_id = {p['id']: p for p in ut}

    for i in MOTTAG_RADER:
        p = per_id[i]
        krav(p['riktning'] == 'tar emot' and (p['giltig_fran'], p['giltig_till']) == ('2027-04-01', '2027-04-14'),
             'V56-C1: oväntad rad ' + i)
        n = 0
        if 'Byggregel vid sändning' in p['kolumner']:
            n += logg.andra(p, 'kolumner.Byggregel vid sändning', NY_BYGG, 'V56-C1', MOTIV_C1, 'V56_T14_MOTTAG')
        # I regeltexten står perioden och sändningen redan först; där räcker versionssträngen.
        n += logg.ersatt(p, GAMMAL_KOD.pattern, NY_KOD_KORT, 'V56-C1', MOTIV_C1, 'V56_T14_MOTTAG', falt=['regel'])
        n += logg.ersatt(p, GAMMAL_KOD.pattern, NY_KOD, 'V56-C1', MOTIV_C1, 'V56_T14_MOTTAG')
        n += logg.ersatt(p, SANDLED.pattern, '', 'V56-C1', MOTIV_C1, 'V56_T14_MOTTAG', falt=['forvantat_beteende', 'testfall'])
        krav(n >= 2, 'V56-C1: mönstret saknas i ' + i)

    p = per_id[BYGG_MOTTAG]
    krav(p['riktning'] == 'tar emot' and (p['giltig_fran'], p['giltig_till']) == ('2027-04-01', '2027-04-14'),
         'V56-C1: oväntad rad ' + BYGG_MOTTAG)
    n = logg.ersatt(p, BYGG_GAMMAL, BYGG_NY, 'V56-C1', MOTIV_C1_BYGG, 'V56_T14_MOTTAG')
    krav(n >= 3, 'V56-C1: mönstret saknas i ' + BYGG_MOTTAG)

    p = per_id[FT08]
    krav(p['giltig_fran'] == '2027-04-01' and not p['giltig_till'], 'V56-C5: oväntad rad ' + FT08)
    n = logg.ersatt(p, FT08_GAMMAL, FT08_NY, 'V56-C5', MOTIV_FT08, 'V56_E2SE6A_PERIOD', falt=['regel', 'forvantat_beteende', 'testfall'])
    krav(n == 3, 'V56-C5: %d fält ändrade i FT-08, väntat 3' % n)

    p = per_id[SANDRAD]
    krav(p['giltig_till'] == '2027-03-31' and p['utgava'] == '26.A r4 + 27.A r1', 'V56-C1: oväntad rad ' + SANDRAD)
    logg.andra(p, 'utgava', '26.A r4', 'V56-C1', MOTIV_D5, 'V56_E2SE6A_PERIOD')

    for i, (monster, ny) in C5_FACIT.items():
        p = per_id[i]
        krav(not p['giltig_till'], 'V56-C5: oväntat slutdatum i ' + i)
        if ny is None:
            # Z09B-K-EL-P26: regeltexten nämner inte profilbytet; facit får perioden för 26.A-profilen i indata.
            n = logg.ersatt(p, r'Förenlig teknisk variant\.', 'Förenlig teknisk variant' + Z09B_TILLAGG, 'V56-C5', MOTIV_C5,
                            'V56_E2SE6A_PERIOD', falt=['forvantat_beteende', 'testfall'])
        else:
            krav(re.search(r'E2SE7A|1 april 2027', p['regel']), 'V56-C5: regeltexten nämner inte profilbytet i ' + i)
            n = logg.ersatt(p, monster, ny, 'V56-C5', MOTIV_C5, 'V56_E2SE6A_PERIOD', falt=['forvantat_beteende', 'testfall'])
        krav(n == 2, 'V56-C5: %d fält ändrade i %s, väntat 2' % (n, i))


def kontroller(ut):
    """Kontroller för rättelserna. Varje lista ska vara tom efter kor()."""
    def galler_efter_0414(p):
        return not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')

    def e2se6a_utan_period(text):
        return any(not PERIODMARKOR.search(text[max(0, m.start() - 200):m.end() + 200]) for m in E2SE6A_UTAN_PERIOD.finditer(text))

    alla_falt = lambda p: [p['regel'], p['forvantat_beteende'], p['testfall']] + [str(v) for v in p['kolumner'].values()]
    return {
        'mottagningsrad_utan_sandtext': [
            p['id'] for p in ut if p['riktning'] == 'tar emot' and p['giltig_till'] and p['giltig_till'] <= '2027-04-14'
            and any(re.search(r'i aktuell profil|sänt APERAK', t) for t in alla_falt(p))],
        'utgava_26a_27a_slutar_fore_27a': [
            p['id'] for p in ut if p['utgava'] == '26.A r4 + 27.A r1' and p['giltig_till'] and p['giltig_till'] <= '2027-03-31'],
        'e2se6a_i_facit_efter_overgang': [
            p['id'] for p in ut if p['sakerhet'] not in ('INFO', 'PROV') and galler_efter_0414(p)
            and any(e2se6a_utan_period(p[f]) for f in ('forvantat_beteende', 'testfall'))],
    }
