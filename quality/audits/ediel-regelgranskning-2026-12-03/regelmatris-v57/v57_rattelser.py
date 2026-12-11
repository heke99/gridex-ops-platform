"""Ändringarna i omgång 22 (regelmatris v57). Anropas av bygg_v57.py på den låsta regelmatris v56.

Varje ändring loggas med fynd-id, motiv, källa och citat i ANDRINGAR_v57.tsv. Källcitaten är ordagranna utdrag ur
originaldokumenten (pdftotext, blanktecken sammanslagna; för tabellrader layoutläget). Dokumenten och deras sha256 står i
GRANSKNING_v57.md. Ägarbeslut citeras ur filerna i repot (rättningsplanen och motsägelseregistret) eller anges som beslut
utan citat. Frågor som kräver svar från Svk/Ediel läggs in som LUCKA med frågetext (ÖPPEN); inga svar är påhittade.
"""
import copy
from collections import OrderedDict


class Fel(Exception):
    pass


def kräv(villkor, text):
    if not villkor:
        raise Fel(text)


DATUM = '2026-12-11'

FYND = OrderedDict([
    ('KAT', 'Fältkatalogens 37 avvikande celler (FALTKATALOG_LUCKOR_v57.json, kalla = matris-logg) som egna rader: KÄLLA '
            '(källbelagd) där källans tabell ger värdet, annars HÄRLEDD.'),
    ('M-01', 'Ägarbeslut 2026-12-11: PRODAT-APERAK SG4 tar emot båda RFF-ordningarna och sänder Z07→LI. Grundfrågan ÖPPEN.'),
    ('M-03', 'SISTAHAND-Z04A-FONSTER: citatet är radens regeltext (ägarbeslut), inte källcitat; märkt i raden.'),
    ('M-04', 'Källcitat ifyllda för Svk31 (S02) och P-29 (Z05H); E31, E40 och U-07-B71058C märkta som Gridex-krav.'),
    ('M-05', 'Z02 fält 209: saknat fält ger ERC 41, fel innehåll ERC 42 (P §2.2 s. 17 och §3.3 s. 93); belägg i raderna.'),
    ('Ä-Z09B', 'Ägarbeslut (rättningsplanen steg 3, godkänd 2026-12-07): Z09B kräver månadsstart utom vid återställning och '
               'efter sen Z04.'),
    ('Ä-DGI', 'Ägarbeslut M-06 (2026-12-11): E66 från DGI utan uppdrag som täcker period och giltighet ger E50; väntande uppdrag ger intern hållning, därefter bearbetning eller E50.'),
    ('ÖPPEN', 'Frågor till Svk/Ediel (M-08, varav E22) som LUCKA-rader med frågetext; inga svar.'),
])

# ---------------------------------------------------------------------------------------------------------------------------
# Källor. Sidnummer är tryckt sida ("Sida N av M"), som i dessa dokument är lika med PDF-sidan. Handboken (H 26B) anges med
# PDF-sida och tryckt sida.
# ---------------------------------------------------------------------------------------------------------------------------
P26 = 'P 26.A r4'
P27 = 'P 27.A r1'
U25 = 'U 25.A-5'
H26 = 'Elmarknadshandboken 26B (NEMHB)'
TABELLRUBRIK_P = 'Fält Fältnamn – engelska Fältnamn – svenska Z01 Z02 Z03 Z04 Z05 Z06 Z08 Z09 Z10 Z13 Z14 Z15 Z18 Notering'
KOLUMNER_P = ['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z08', 'Z09', 'Z10', 'Z13', 'Z14', 'Z15', 'Z18']

# Tabellraderna i P 26.A r4 §2.2 (huvudtyp) för fälten i KAT-cellerna: fält -> (sida, ordagrann tabellrad).
P26_TABELL = OrderedDict([
    ('209', (17, '209 Object Id Anläggnings-id R R R R R R R R R - D R R')),
    ('302', (18, '302 Report start date Rapportstartdatum - - - O - - - - - R D - -')),
    ('216', (18, '216 Validity start date - - - - - R - D R - - - -')),
    ('508', (19, '508 Observation length Tidslängd (tidsperiod) - - - R - D - - R - D - -')),
    ('326', (19, '326 Tillståndets tidstämpel - - - - - - - - - - D O O')),
    ('506', (21, '506 - - - - - - - - - R D - -')),
    ('319', (22, '319 Referens till anläggning - - - D - - - - - - - - -')),
    ('325', (23, '325 Permission ID Tillståndets id - - - - - - - - - - D R R')),
    ('227', (23, '227 End user ID Kund-id R R R R R D R D - R D R R')),
    ('228', (23, '228 End user Name Namn-elanvändare R R R R R D R D - R D R R')),
    ('316', (23, '316 End user Country Land-elanvändare R R R R R D R D - R R R R')),
    ('235', (23, '235 Postnr-anläggning O O O O O O O - - - O - -')),
    ('236', (23, '236 Postort-anläggning O O O O O O O - - - O - -')),
])


def p26_varde(falt, meddelande):
    """Huvudtypens värde ur tabellraden: de sista 13 tecknen R/D/O/- är kolumnerna Z01–Z18."""
    tok = P26_TABELL[falt][1].split()[-13:]
    kräv(all(t in ('R', 'D', 'O', '-') for t in tok), 'tabellraden för %s har inte 13 kodkolumner' % falt)
    return dict(zip(KOLUMNER_P, tok))[meddelande]


# UTILTS 25.A-5 §3.7.2, tabellerna för enskilda mätvärden (s. 59–60) och aggregerade mätvärden (s. 61).
U_ENSKILDA = 'Tidsserier för enskilda mätvärden (E30, E66, S07)'
U_MATARST = ('Mätarställningar Fältnamn – Fältnamn – svenska E30 E66 S07 Notering', 59)
U_MATARST_520 = ('520 Meter reading Kvantitetskvalitet D - - Mätaravläsningskvalitet.', 59)
U_MATARST_520_VILLKOR = 'Obligatoriskt om mätaravläsningsvärdet (fält 517) har'
U_MAXEFFEKT = ('Maxeffektvärden Fältnamn – Fältnamn – svenska E30 E66 S07 Notering', 60)
U_MAXEFFEKT_521 = '521 Maximum Supplied Maxeffektvärde - D - Maxeffektvärde (i kilowatt)'
U_MAXEFFEKT_520 = ('520 Meter reading Kvantitetskvalitet - D - Mätaravläsningskvalitet.', 60)
U_MAXEFFEKT_520_VILLKOR = 'Obligatoriskt om värde i fält 521 har lägre kvalitet än'
U_AGGREGAT = ('Tidsserier för aggregerade mätvärden (E31, S01, S05)', 61)
U_AGGREGAT_TABELL = 'Energimängd – aggregerade värden'

# (semantik, meddelande) -> (sakerhet, källans värde eller None, sida, citat, motiv)
UTILTS_CELLER = {
    ('meter_reading_quality', 'E66'): 'KÄLLA',
    ('meter_reading_quality', 'S07'): 'KÄLLA',
    ('maximum_power_quality', 'S07'): 'KÄLLA',
    ('meter_reading_quality', 'E31'): 'HÄRLEDD',
    ('meter_reading_quality', 'S05'): 'HÄRLEDD',
    ('maximum_power_quality', 'E31'): 'HÄRLEDD',
    ('maximum_power_quality', 'S05'): 'HÄRLEDD',
}
SEMANTIK_TEXT = {
    'meter_reading_quality': ('kvantitetskvaliteten för mätarställningen (fält 520 för fält 517, QTY+220)', U_MATARST,
                              U_MATARST_520, U_MATARST_520_VILLKOR, 'Mätarställningar'),
    'maximum_power_quality': ('kvantitetskvaliteten för maxeffektvärdet (fält 520 för fält 521, QTY+42)', U_MAXEFFEKT,
                              U_MAXEFFEKT_520, U_MAXEFFEKT_520_VILLKOR, 'Maxeffektvärden'),
}

# Ägarbeslut och övriga citat.
K57 = OrderedDict([
    ('M01_BESLUT', ('Motsägelseregistret (rattningsplan-2026-12-07/MOTSAGELSER.md, M-01, före v57); P 26.A r4 s. 131; P 27.A r1 s. 131',
                    'MOTSAGELSER.md M-01: "Ägarbeslut 2026-12-11: ta emot båda, sänd Z07→LI." P 26.A r4 s. 131 och P 27.A r1 s. 131, '
                    'positivt exempel: "RFF+LI:99997\' RFF+Z07:735999888777777778\'"; negativt exempel: '
                    '"RFF+Z07:735999888000000086\' RFF+LI:10491001\'"')),
    ('M03', ('P 27.A r1 s. 15 och s. 66 (radens kalla_citat)',
             'P 27.A r1 s. 15: "Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot '
             'PRODAT Z04A är uppfyllda." s. 66: "I övrigt får koderna Z26 (Z04A) och E34 (Z06E) endast användas efter bilateral '
             'överenskommelse."')),
    ('H_S02', ('Elmarknadshandboken 26B (NEMHB) PDF-s. 141 (tryckt 140) och PDF-s. 142 (tryckt 141)',
               'PDF-s. 141: "I samband med leveransstarten med UTILTS-meddelandet S02 uppdelad i månadsenergier för tolv kommande '
               'kalendermånader, baserat på motsvarande månadsenergier för föregående år. Detta innebär att negativa värden inte ska '
               'förekomma." PDF-s. 142: "Om en bilateral överenskommelse finns kan även UTILTS-meddelandet S02 användas för en '
               'dygnsavräknad anläggning. Finns inte en sådan överenskommelse kommer ett eventuellt meddelande troligen avvisas med '
               'negativt APERAK av mottagaren." och "därför ska koden SCH användas även här."')),
    ('P91', ('P 26.A r4 s. 16 och s. 91',
             'P 26.A r4 s. 16: "Villkoren angivna i detta kapitel gäller före eventuellt motstridiga villkor angivna i bilaga 4." '
             's. 91: "Om tillåtna värden och villkor inte är uppfyllda enligt bilagan avvisas anläggningen."')),
    ('GRIDEX', ('Radens egen sakerhet (GRIDEX) och kallkategori (gridex)',
                'Ingen källa: Gridex-krav. Regeln citerar radens regeltext (matrisFalt regel).')),
    ('M05_26', ('P 26.A r4 §2.2 s. 17 och §3.3 s. 93 och 96',
                '§2.2 s. 17: "209 Object Id Anläggnings-id R R R R R R R R R - D R R"; s. 93: "Används för att indikera att ett '
                'obligatoriskt fält saknas." och "Används för att indikera felaktigt innehåll i ett fält."; s. 96: "Exempel: Om fält '
                '209/anläggnings-id saknas, ange beskrivning: ”Anläggnings-id saknas, kundid = 12345”"')),
    ('M05_27', ('P 27.A r1 §2.2 s. 17 och §3.3 s. 93 och 96',
                '§2.2 s. 17: "209 Object Id Anläggnings-id R R R R R R R R R - D R R"; s. 93: "Används för att indikera att ett '
                'obligatoriskt fält saknas." och "Används för att indikera felaktigt innehåll i ett fält."; s. 96: "Exempel: Om fält '
                '209/anläggnings-id saknas, ange beskrivning: ”Anläggnings-id saknas, kundid = 12345”"')),
    ('Z09B', ('Rättningsplanen (rattningsplan-2026-12-07/RATTNINGSPLAN.md, rubrik och steg 3); H 26B tryckt s. 97 (rad R-ALLM-X-043)',
              'RATTNINGSPLAN.md: "Rättnings- och byggplan (godkänd av ägaren 2026-12-07)"; steg 3: "Månadsspärren för Z09B får undantag '
              'för återställning och för fallet efter sen Z04 (ny migrering över `20260930200545`)."')),
    ('DGI', ('U 25.A-5 Bilaga 2 s. 131 och ändringslogg s. 10; motsägelseregistret M-06 (före v57)',
             'U 25.A-5 s. 131 (E50): "Felkoden används också för fallet att anläggningen är känd, men perioden är fel." s. 10: '
             '"Istället används felkoden E50 (Invalid period) för fallet att anläggningen är känd"; MOTSAGELSER.md M-06: '
             '"20261211000600 (G2-DGI-HOLD) ger E50 när uppdraget inte täcker giltigheten."')),
    ('E22', ('Raden E22 (ägarens svar E22)', 'E22: "Det fastställer inte en generell 42/302 respektive 42/321."')),
    ('OPPEN', ('Motsägelseregistret M-08 (före v57) och felregistret granskning-main-f7d0e58/FELREGISTER.md',
               'MOTSAGELSER.md M-08: "DUBBEL-LI; 327 som period → 40/109; Z06E-ICKEDOD; E22; S05 valuta; S02 dygnsavräkning; E47 fält '
               '210; skyddad identitet (matrisen har kod 89 före 1); kvittens per IDE"')),
])

M01_NOT = ('Ägarbeslut 2026-12-11 (M-01, v57): vid mottagning godtas båda ordningarna Z07→LI och LI→Z07; sändning använder Z07→LI '
           '(M01-APERAK-RFF-ORDNING). "Avvisas med LI→Z07" i väntat utfall gäller inte mottagningen.')
M03_NOT = ('M-03 (v57, 2026-12-11): citatet i regeln SISTAHAND-Z04A-FONSTER ("Från 2027-07-01 används Z04A (CAV+Z26) bara när '
           'sistahandsleverantören tar över.") är radens regeltext enligt ägarbeslutet (Ä4, F-041), inte ett källcitat. Fönstret '
           '"tidigast dagen efter inflyttsdagen" står inte i P 27.A r1 (ordet inflytt finns inte i anvisningen). Källcitaten är '
           'kalla_citat (P 27.A r1 s. 15 och s. 66).')
M04_GRIDEX = ('M-04 (v57, 2026-12-11): Gridex-krav utan källa; kalla_citat är tom med avsikt. Regeln %s citerar radens regeltext.')
M05_NOT = ('M-05 (v57, 2026-12-11): fält 209 är R i Z02 (§2.2 s. 17). Saknat 209 ger ERC 41 med A904 209 ("Används för att '
           'indikera att ett obligatoriskt fält saknas.", §3.3 s. 93) och A905 med kundid (s. 96); fel innehåll ger ERC 42. '
           'Kolumnen Felkod är oförändrad. Kodens felkod FIELD_MATRIX_FIELD_FORMAT_INVALID och rubriken "ogiltig registerstruktur" '
           'passar bara fel innehåll och rättas i koden i ett eget steg.')
Z09B_NOT = ('Ägarbeslut (rättningsplanen steg 3, godkänd 2026-12-07; v57): månadsspärren har undantag för återställning av '
            'balansansvar och för fallet efter sen Z04, se R-ALLM-X-043-UNDANTAG.')


def tom_rad(mall, rad_id):
    rad = OrderedDict((k, copy.deepcopy(v)) for k, v in mall.items())
    for k in rad:
        if isinstance(rad[k], list):
            rad[k] = []
        elif isinstance(rad[k], str):
            rad[k] = ''
    rad['id'] = rad_id
    rad['befintligt_id'] = rad_id
    rad['rad'] = 0
    rad['kolumner'] = OrderedDict()
    rad['flik'] = 'Regelmatris v57'
    rad['falt'] = 'X'
    rad['riktning'] = 'ej angiven'
    return rad


class Logg57:
    """En ändringspost per (rad, fält); en ny rad har en post med fältet '(ny rad)'."""

    def __init__(self):
        self.poster = []
        self.index = set()

    def post(self, rad_id, fynd, falt, fore, efter, motiv, kalla_nyckel=None, kalla=None):
        kräv(fynd in FYND, 'okänt fynd-id ' + fynd)
        kräv((rad_id, falt) not in self.index, 'två ändringar av samma fält: %s %s' % (rad_id, falt))
        if kalla_nyckel:
            kalla = K57[kalla_nyckel]
        kräv(kalla and kalla[0] and kalla[1], 'ändring utan källa: ' + rad_id)
        self.index.add((rad_id, falt))
        self.poster.append(OrderedDict([('rad_id', rad_id), ('fynd_id', fynd), ('falt', falt), ('fore', fore), ('efter', efter),
                                        ('motiv', motiv), ('kalla', kalla[0]), ('citat', kalla[1])]))

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel):
        gammalt = rad[falt]
        kräv(gammalt != nytt, 'ingen ändring: %s %s' % (rad['id'], falt))
        self.post(rad['id'], fynd, falt, gammalt, nytt, motiv, kalla_nyckel)
        rad[falt] = nytt
        if fynd not in rad['andringar_v57']:
            rad['andringar_v57'].append(fynd)

    def ny(self, rad, fynd, motiv, kalla_nyckel=None, kalla=None):
        rad['andringar_v57'] = [fynd]
        self.post(rad['id'], fynd, '(ny rad)', None, rad['id'], motiv, kalla_nyckel, kalla)


def lagg_till_not(logg, rad, not_text, fynd, motiv, kalla_nyckel):
    kräv(not_text not in rad['sakerhet_grund'], 'noten finns redan: ' + rad['id'])
    logg.andra(rad, 'sakerhet_grund', (rad['sakerhet_grund'] + ' ' + not_text).strip(), fynd, motiv, kalla_nyckel)


def overlappar(rad, fran, till):
    return (not rad['giltig_fran'] or not till or rad['giltig_fran'] <= till) and (not rad['giltig_till'] or rad['giltig_till'] >= fran)


# ---------------------------------------------------------------------------------------------------------------------------
# KAT: de 37 avvikande cellerna
# ---------------------------------------------------------------------------------------------------------------------------
def kat_rader(per_id, ut, luckor, logg, mall):
    celler = [c for c in luckor['celler'] if c.get('kalla') == 'matris-logg']
    kräv(len(celler) == 37, 'väntade 37 KAT-celler med kalla matris-logg, fick %d' % len(celler))
    period = luckor['period']
    nya = []
    for c in celler:
        kräv(c['id'] not in per_id, 'KAT-id finns redan i v56: ' + c['id'])
        familj, medd, falt = c['familj'], c['meddelande'], c['falt']
        fran, till = period[familj]['f'], period[familj]['t'] or ''
        rad = tom_rad(mall, c['id'])
        rad.update(typ='fält', flik='Fältkatalogens luckor v57', falt=falt, giltig_fran=fran, giltig_till=till,
                   riktning='skickar och tar emot', roll='DDQ och DGI (fältkravet gäller både sändning och mottagning)')
        if familj == 'PRODAT':
            sida, tabellrad = P26_TABELL[falt]
            varde = p26_varde(falt, medd)
            kräv(varde == c['katalog'], '%s: källans huvudtyp %s ≠ katalogen %s' % (c['id'], varde, c['katalog']))
            matrisrader = sorted(p['id'] for p in ut if p['typ'] == 'fält' and p['meddelande'] == 'PRODAT ' + medd
                                 and str(p['falt']) == falt and overlappar(p, fran, till))
            kräv(matrisrader, c['id'] + ': inga matrisrader')
            undertyp = sorted({str(v) for v in ((per_id[i]['kolumner'] or {}).get('R/D/O i undertypen') for i in matrisrader) if v})
            rad.update(meddelande='PRODAT ' + medd, utgava='26.A r4', sakerhet='KÄLLA',
                       kalla_dokument=P26, kalla_sida='%s §2.2 s. %d, fält %s' % (P26, sida, falt), citat_typ='utdrag')
            rad['kalla_citat'] = '%s §2.2 s. %d: "%s" (tabellen "%s")' % (P26, sida, tabellrad, TABELLRUBRIK_P)
            rad['regel'] = ('Fält %s i PRODAT %s på huvudtypsnivå: %s enligt %s §2.2 s. %d. På undertypsnivå gäller matrisens rader '
                            '(%s), som har %s.' % (falt, medd, varde, P26, sida, ', '.join(matrisrader), c['matrisVarde']))
            rad['sakerhet_grund'] = (
                'Omgång 22 (v57, fältkatalogens luckor): KÄLLBELAGD. Källans huvudtypstabell ger %s för fält %s i %s, samma värde som '
                'den gamla fältkatalogen. Matrisens undertypsrader ger %s. Ägarbeslut 2026-12-10: matrisen vinner och katalogen fyller '
                'luckor; cellen körs i läget logg (quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json).'
                % (varde, falt, medd, c['matrisVarde']))
            kalla_varde = varde
            status = 'KÄLLBELAGD'
        else:
            sem = c['semantik']
            text, rubrik, rad520, villkor, avsnitt = SEMANTIK_TEXT[sem]
            sakerhet = UTILTS_CELLER[(sem, medd)]
            matrisrader = sorted(p['id'] for p in ut if p['typ'] == 'fält' and p['meddelande'] == 'UTILTS ' + medd and str(p['falt']) == falt)
            kräv(matrisrader, c['id'] + ': inga matrisrader')
            rad.update(meddelande='UTILTS ' + medd, utgava='', kalla_dokument=U25, citat_typ='utdrag')
            if sakerhet == 'KÄLLA':
                tok = rad520[0].split()
                kolumn = {'E30': tok[4], 'E66': tok[5], 'S07': tok[6]}
                kalla_varde = kolumn[medd]
                kräv(kalla_varde == '-', c['id'] + ': väntade "-" i källan')
                rad['kalla_sida'] = '%s §3.7.2 s. %d (%s)' % (U25, rad520[1], avsnitt)
                rad['kalla_citat'] = ('%s §3.7.2 s. %d: "%s" "%s" "%s"; s. 59: "%s"' % (U25, rad520[1], rubrik[0], rad520[0], villkor, U_ENSKILDA))
                rad['regel'] = ('UTILTS %s: %s används inte enligt %s s. %d (kolumnen %s har "-"). Den gamla fältkatalogen har X; matrisens '
                                'rader för fält 520 i %s har D.' % (medd, text, U25, rad520[1], medd, medd))
                rad['sakerhet_grund'] = (
                    'Omgång 22 (v57, fältkatalogens luckor): KÄLLBELAGD. Tabellen %s för enskilda mätvärden har "-" för %s i %s, vilket '
                    'stöder katalogens X (används inte). Matrisens D kommer från raderna för fält 520 utan uppdelning per kvantitet. '
                    'Ägarbeslut 2026-12-10: matrisen vinner och katalogen fyller luckor; cellen körs i läget logg.' % (avsnitt, text, medd))
                status = 'KÄLLBELAGD'
            else:
                kalla_varde = None
                rad['kalla_sida'] = '%s §3.7.2 s. %d (aggregerade mätvärden)' % (U25, U_AGGREGAT[1])
                rad['kalla_citat'] = '%s §3.7.2 s. %d: "%s" "%s"' % (U25, U_AGGREGAT[1], U_AGGREGAT[0], U_AGGREGAT_TABELL)
                rad['regel'] = ('UTILTS %s: %s. Källan har ingen cell för detta i %s; värdet är härlett. Den gamla fältkatalogen har X; '
                                'matrisens rader för fält 520 i %s har D.' % (medd, text, medd, medd))
                rad['sakerhet_grund'] = (
                    'Omgång 22 (v57, fältkatalogens luckor): HÄRLEDD. Avsnittet för aggregerade mätvärden (%s) har bara tabellen "%s" '
                    '(fält 516, 520 och 507b); tabellerna för mätarställning (517) och maxeffekt (521) gäller enskilda mätvärden (E30, E66, '
                    'S07). Att %s inte används i %s följer av avsnittens indelning men står inte som en egen cell; därför HÄRLEDD. Ägarbeslut '
                    '2026-12-10: matrisen vinner och katalogen fyller luckor; cellen körs i läget logg.'
                    % (U_AGGREGAT[0], U_AGGREGAT_TABELL, text, medd))
                status = 'HÄRLEDD'
            rad['sakerhet'] = sakerhet
            undertyp = []
        rad['forvantat_beteende'] = ('Fältkravet för cellen %s: källan %s, katalogen %s, matrisen %s; matrisens värde gäller enligt '
                                     'ägarbeslutet 2026-12-10, i läget logg tills villkorsmotorn för D-fält följer med.'
                                     % (c['id'], kalla_varde if kalla_varde else 'anger inget eget värde', c['katalog'], c['matrisVarde']))
        rad['testfall'] = ('Indata: %s %s fält %s%s. Förväntat: registret ger katalogvärdet %s med matrisvärdet %s i params.matrisRdo '
                           '(läget logg).' % (familj, medd, falt, ' (' + c['semantik'] + ')' if c.get('semantik') else '',
                                              c['katalog'], c['matrisVarde']))
        rad['kolumner'] = OrderedDict([
            ('Familj', familj), ('Meddelande', medd), ('Fält', falt), ('Semantik', c.get('semantik') or ''),
            ('Katalogvärde', c['katalog']), ('Matrisvärde', c['matrisVarde']),
            ('Källans värde', kalla_varde if kalla_varde else 'inget eget värde i källan'),
            ('Status v57', status), ('Läge', 'logg'), ('Matrisrader', ', '.join(matrisrader)),
            ('R/D/O i undertypen (matrisrader)', ', '.join(undertyp)),
        ])
        logg.ny(rad, 'KAT', 'Ny rad för KAT-cellen %s (%s).' % (c['id'], status),
                kalla=(rad['kalla_sida'], rad['kalla_citat']))
        nya.append(rad)
    return nya


# ---------------------------------------------------------------------------------------------------------------------------
# M-01, M-03, M-04, M-05, ägarbesluten och öppna frågor
# ---------------------------------------------------------------------------------------------------------------------------
OPPNA = [
    ('M08-DUBBEL-LI', 'PRODAT', 'G2-DUBBEL-LI; Svk9',
     'Ska ett mottaget PRODAT Z04 med två RFF+LI (fält 226) i samma LIN avvisas med ERC 42 och A904 226, och var står det i anvisningen? '
     'Raden Svk9 anger att källan inte ger någon kod för dubbletten.'),
    ('M08-327-PERIOD', 'PRODAT', 'G2-D-327-PERIOD-109',
     'Vilken APERAK-kvittens gäller för ett mottaget Z15 där fält 327 anges som period i stället för en tidpunkt: ERC 40 med A903 109 '
     '(som felregistret läser P 26.A r4 s. 93 och 122), eller en annan kod?'),
    ('M08-Z06E-ICKEDOD', 'PRODAT', 'G2-Z06E-ICKEDOD',
     'Hur ska mottagaren avgöra att en Z06E (E34) som inte gäller dödsfall bygger på en bilateral överenskommelse (P 27.A r1 s. 66), och '
     'med vilken kod avvisas den annars?'),
    ('M08-E22', 'PRODAT', 'E22; G2-E22-302',
     'Ger rapportstart (fält 302) före begärd start i Z14 ERC 42 med A904 302, och rapportslut (fält 321) efter begärt slut i Z14VH ERC 42 '
     'med A904 321? Ägarens svar E22 säger att källan inte fastställer en generell 42/302 respektive 42/321.'),
    ('M08-S05-VALUTA', 'UTILTS', 'G2-S05-VALUTA',
     'Ska ett mottaget S05 med MOA utan valuta, PRI utan CUX eller tom PRI avvisas med ERC 41 (U 25.A-5 Bilaga 1 s. 127), och vilken kod '
     'gäller för en ogiltig valutakod?'),
    ('M08-S02-DYGN', 'UTILTS', 'G2-S02-AVTAL; Svk31; E31',
     'Vilken kvittens ska ett S02 för en dygnsavräknad anläggning utan bilateral överenskommelse få? Handboken säger att det "troligen" '
     'avvisas med negativt APERAK men anger ingen kod.'),
    ('M08-E47-210', 'UTILTS', 'F-ERR-531 (E47)',
     'Ska avvisningsorsak E47 (No ongoing switch for metering point) användas när avtalets startdatum (fält 210) inte motsvarar ett '
     'leverantörsbyte på angivet datum, och i vilka UTILTS-typer?'),
    ('M08-SKYDDAD-ID', 'PRODAT', 'G2-SKYDDAD-ID',
     'I vilken ordning ska kundidentiteten anges i egen Z01 och Z03 för en kund med skyddad identitet: personnummer, födelsedatum (kod 1) '
     'eller nätets kund-id (kod 89)? Matrisen har kod 89 före kod 1.'),
    ('M08-KVITTENS-PER-IDE', 'UTILTS', 'G2-KVITTENS-PER-IDE; U-07-B71058C',
     'Godtar Svk och motparterna att UTILTS-kvittenser grupperas per originalmeddelande (högst en positiv APERAK, en negativ och ett '
     'UTILTS-ERR) i stället för per transaktion (IDE), som källan tillåter?'),
]


def m_rader(per_id, logg, mall):
    nya = []
    # M-01: beslutsrad, öppen fråga och noter i kontrollraderna som avvisar LI→Z07.
    r = tom_rad(mall, 'M01-APERAK-RFF-ORDNING')
    r.update(sakerhet='BESLUT', typ='regel', meddelande='APERAK', riktning='skickar och tar emot', roll='DDQ och DGI',
             utgava='26.A r4 + 27.A r1', citat_typ='beslut', kalla_dokument='%s; %s; ägarbeslut 2026-12-11' % (P26, P27),
             kalla_sida='%s s. 131; %s s. 131 (exemplen)' % (P26, P27), kalla_citat=K57['M01_BESLUT'][1])
    r['regel'] = ('PRODAT-APERAK, SG4: vid mottagning godtas både RFF+Z07 före RFF+LI och RFF+LI före RFF+Z07. Vid sändning, i byggare och '
                  'när riktningen är okänd används Z07→LI. Högst två RFF och inga dubbletter.')
    r['forvantat_beteende'] = 'Mottagen APERAK med LI→Z07 eller Z07→LI tolkas lika; egen APERAK byggs med RFF+Z07 före RFF+LI.'
    r['testfall'] = ('Indata: mottagen PRODAT-APERAK med RFF+LI före RFF+Z07; förväntat: godtas. Indata: egen APERAK; förväntat: RFF+Z07 '
                     'före RFF+LI. Indata: tre RFF eller två RFF+LI; förväntat: fel.')
    r['sakerhet_grund'] = ('Ägarbeslut 2026-12-11 (M-01). Anvisningen visar båda ordningarna i sina exempel (P 26.A r4 och P 27.A r1 s. 131). '
                           'Grundfrågan till Svk/Ediel står öppen i M01-APERAK-RFF-ORDNING-FRAGA.')
    logg.ny(r, 'M-01', 'Ägarbeslutet 2026-12-11 om RFF-ordningen som rad.', 'M01_BESLUT')
    nya.append(r)
    f = tom_rad(mall, 'M01-APERAK-RFF-ORDNING-FRAGA')
    f.update(sakerhet='LUCKA', typ='regel', meddelande='APERAK', lucka=['M-01'], kalla_dokument='%s; %s' % (P26, P27),
             kalla_sida='%s s. 131; %s s. 131' % (P26, P27), citat_typ='utdrag', kalla_citat=K57['M01_BESLUT'][1],
             hantering='ÖPPEN: kräver svar från Svk/Ediel; ägaren skickar frågan')
    f['regel'] = ('ÖPPEN fråga till Svk/Ediel: Vilken ordning gäller för RFF+Z07 och RFF+LI i SG4 i PRODAT-APERAK (26.A och 27.A)? '
                  'Anvisningens positiva exempel visar RFF+LI före RFF+Z07 och det negativa exemplet RFF+Z07 före RFF+LI. Är båda ordningarna '
                  'tillåtna, eller kommer en rättad utgåva?')
    f['sakerhet_grund'] = 'Öppen källfråga (M-01). Till dess gäller ägarbeslutet 2026-12-11 i M01-APERAK-RFF-ORDNING.'
    logg.ny(f, 'M-01', 'Grundfrågan i M-01 som öppen rad.', 'M01_BESLUT')
    nya.append(f)
    for i in ('CTRL-APERAK-ORDER-P26-B5-05', 'CTRL-APERAK-ORDER-P26-B5-05-MOTTAG-2027-04-14', 'CTRL-APERAK-ASSOC-P27-B5-04'):
        rad = per_id[i]
        kräv('LI→Z07' in rad['regel'] and 'Avvisas' in rad['regel'], i + ': väntade "Avvisas" med LI→Z07')
        lagg_till_not(logg, rad, M01_NOT, 'M-01', 'Kontrollraden avvisar LI→Z07; ägarbeslutet godtar båda vid mottagning.', 'M01_BESLUT')

    # M-03
    lagg_till_not(logg, per_id['Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01'], M03_NOT, 'M-03',
                  'Citatet i SISTAHAND-Z04A-FONSTER märkt som regeltext (ägarbeslut).', 'M03')

    # M-04
    svk31 = per_id['Svk31']
    logg.andra(svk31, 'kalla_citat', K57['H_S02'][1], 'M-04', 'Källcitat för tolv månader, negativa värden och S02 utan överenskommelse '
               '(reglerna UTILTS-MOTT-S02-TOLV-MANADER, -NEGATIV och -AVTAL).', 'H_S02')
    logg.andra(svk31, 'citat_typ', 'manuellt utdrag', 'M-04', 'Citatet är nu ett källutdrag, inte ett beslut.', 'H_S02')
    logg.andra(svk31, 'kalla_sida', 'H 26B PDF-s. 135, 141–142 (tryckt 134, 140–141); U s. 132', 'M-04',
               'Sidorna anges som PDF-sida och tryckt sida.', 'H_S02')
    p29 = per_id['P-29']
    logg.andra(p29, 'kalla_citat', K57['P91'][1], 'M-04', 'Källcitat för s. 91 (regeln PRODAT-MOTT-Z05H-FALTFEL).', 'P91')
    logg.andra(p29, 'kalla_sida', 'P 26.A r4, 16 och 91', 'M-04', 'Sidan 91 tillagd.', 'P91')
    for i, regel in (('E31', 'UTILTS-MOTT-S02-AVTAL'), ('E40', 'E73-INTERN-SVARSFRIST'), ('U-07-B71058C', 'UTILTS-KVITTENS-PER-ORIGINAL')):
        rad = per_id[i]
        kräv(rad['sakerhet'] == 'GRIDEX' and not rad['kalla_citat'], i + ': väntade GRIDEX utan citat')
        lagg_till_not(logg, rad, M04_GRIDEX % regel, 'M-04', 'Märkt som Gridex-krav.', 'GRIDEX')

    # M-05
    for i, nyckel in (('FK-PF-Z02L-209', 'M05_26'), ('FK-PF-Z02LK-209', 'M05_26'), ('FK-P27-PF-Z02L-209', 'M05_27'),
                      ('FK-P27-PF-Z02LK-209', 'M05_27')):
        rad = per_id[i]
        kräv(str(rad['kolumner'].get('Felkod', '')).startswith('Saknas: ERC 41, A904 209'), i + ': oväntad Felkod')
        lagg_till_not(logg, rad, M05_NOT if nyckel == 'M05_26' else M05_NOT.replace('§2.2 s. 17', 'P 27.A r1 §2.2 s. 17'),
                      'M-05', 'Belägg för 41 respektive 42.', nyckel)

    # Ägarbeslut Z09B
    z = tom_rad(mall, 'R-ALLM-X-043-UNDANTAG')
    z.update(sakerhet='BESLUT', typ='regel', meddelande='ALLM', citat_typ='beslut',
             kalla_dokument='Ägarbeslut (rättningsplanen 2026-12-07, steg 3)', kalla_sida='RATTNINGSPLAN.md steg 3',
             kalla_citat=K57['Z09B'][1], roll='DDQ (egen Z09B)', riktning='skickar')
    z['regel'] = ('Z09B (byte av balansansvarig) får bara gälla från den första i en kalendermånad (R-ALLM-X-043), utom vid återställning '
                  'av balansansvar och i fallet efter sen Z04. I de två fallen gäller inte månadsspärren.')
    z['forvantat_beteende'] = 'Egen Z09B mitt i månaden stoppas, utom vid återställning av balansansvar och efter sen Z04.'
    z['testfall'] = ('Indata: egen Z09B med start den 15:e utan undantag; förväntat: stoppas. Indata: samma vid återställning eller efter sen '
                     'Z04; förväntat: tillåts.')
    z['sakerhet_grund'] = ('Ägarbeslut: rättningsplanen godkänd av ägaren 2026-12-07, steg 3 (BRP-bortfall). Grundregeln står i '
                           'R-ALLM-X-043 (H 26B tryckt s. 97). Motsägelse M-07 stängd 2026-12-11.')
    logg.ny(z, 'Ä-Z09B', 'Ägarbeslutet om undantagen från månadsstart som rad.', 'Z09B')
    nya.append(z)
    lagg_till_not(logg, per_id['R-ALLM-X-043'], Z09B_NOT, 'Ä-Z09B', 'Hänvisning till undantagen.', 'Z09B')

    # Ägarbeslut G2-DGI-HOLD
    d = tom_rad(mall, 'G2-DGI-HOLD-E50')
    d.update(sakerhet='BESLUT', typ='regel', meddelande='E66', citat_typ='beslut', roll='DGI tar emot', riktning='tar emot',
             kalla_dokument='%s; ägarbeslut G2-DGI-HOLD' % U25, kalla_sida='%s Bilaga 2 s. 131; s. 10' % U25, kalla_citat=K57['DGI'][1])
    d['regel'] = ('Mottaget 23-DGI-E66 för en anläggning där det inte finns något DGI-uppdrag (aktivt eller väntande) som täcker '
                  'mätvärdenas period och giltighet besvaras med UTILTS-ERR med avvisningsorsak E50. Ett uppdrag som väntar på '
                  'godkännande hanteras i G2-DGI-VANTANDE-HALLNING.')
    d['forvantat_beteende'] = 'Positiv CONTRL och UTILTS-ERR med E50 för transaktionen.'
    d['testfall'] = ('Indata: 23-DGI-E66 där uppdraget saknas eller har gått ut för perioden; förväntat: UTILTS-ERR E50 '
                     '(jämför AGT UTILTS UE1 och UE2: positiv CONTRL och negativt UTILTS).')
    d['sakerhet_grund'] = ('Ägarbeslut G2-DGI-HOLD: E50 när uppdraget varken täcker period eller giltighet (2026-12-11). Motsägelse M-06 '
                           'stängd 2026-12-11. Se R-UTILTS-X-103, R-UTILTS-X-104, V29-UTILTS_AGT-UE1 och V29-UTILTS_AGT-UE2.')
    logg.ny(d, 'Ä-DGI', 'Ägarbeslutet G2-DGI-HOLD som rad.', 'DGI')
    nya.append(d)
    v = tom_rad(mall, 'G2-DGI-VANTANDE-HALLNING')
    v.update(sakerhet='BESLUT', typ='regel', meddelande='E66', citat_typ='beslut', roll='DGI tar emot', riktning='tar emot',
             kalla_dokument='Ägarbeslut M-06 (2026-12-11)', kalla_sida='rattningsplan-2026-12-07/MOTSAGELSER.md, M-06',
             kalla_citat='')
    v['regel'] = ('Mottaget 23-DGI-E66 medan DGI-uppdraget för anläggningen väntar på godkännande hålls internt och avvisas inte. '
                  'Blir uppdraget aktivt bearbetas mätserien; avslås uppdraget besvaras meddelandet med UTILTS-ERR E50.')
    v['forvantat_beteende'] = ('Intern hållning utan avvisning så länge uppdraget väntar; därefter bearbetning (aktivt uppdrag) eller '
                               'UTILTS-ERR E50 (avslaget uppdrag).')
    v['testfall'] = ('Indata: 23-DGI-E66 med väntande uppdrag; förväntat: hålls, ingen UTILTS-ERR. Uppdraget aktiveras; förväntat: '
                     'mätserien bearbetas. Uppdraget avslås; förväntat: UTILTS-ERR E50.')
    v['sakerhet_grund'] = ('Ägarbeslut M-06 2026-12-11 (förmedlat av samordnaren efter två granskare): väntande uppdrag ger intern '
                           'hållning, inte E50. Koden svarar i dag E50 direkt; rättas i ett eget kodsteg.')
    logg.ny(v, 'Ä-DGI', 'Ägarbeslutet M-06 om väntande uppdrag som rad.', kalla=('Ägarbeslut M-06 (2026-12-11), förmedlat av samordnaren',
            'Beslut utan citat: väntande uppdrag hålls internt; aktivt uppdrag ger bearbetning, avslaget ger E50.'))
    nya.append(v)

    # Öppna frågor (M-08, varav E22)
    for rad_id, medd, ref, fraga in OPPNA:
        o = tom_rad(mall, rad_id)
        o.update(sakerhet='LUCKA', typ='regel', meddelande=medd, lucka=['M-08'], hantering='ÖPPEN: kräver svar från Svk/Ediel; ägaren skickar frågan',
                 kalla_dokument='Motsägelseregistret M-08', kalla_sida='rattningsplan-2026-12-07/MOTSAGELSER.md, M-08')
        o['regel'] = 'ÖPPEN fråga till Svk/Ediel: ' + fraga
        o['sakerhet_grund'] = 'Öppen källfråga (M-08), felregistret: %s. Inget svar är infört; matrisens befintliga rader gäller till dess.' % ref
        logg.ny(o, 'ÖPPEN', 'Frågan som öppen rad.', 'E22' if rad_id == 'M08-E22' else 'OPPEN')
        nya.append(o)
    return nya


def kor(per_id, ut, luckor):
    logg = Logg57()
    mall = ut[0]
    for p in ut:
        p['andringar_v57'] = []
    nya = m_rader(per_id, logg, mall) + kat_rader(per_id, ut, luckor, logg, mall)
    return logg, nya
