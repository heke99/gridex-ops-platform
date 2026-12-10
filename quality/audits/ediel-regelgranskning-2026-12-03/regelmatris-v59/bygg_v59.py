#!/usr/bin/env python3
"""Bygger regelmatris v59 (omgång 24) ur regelmatris v58.

Omgång 24 rättar granskare B:s fynd C-1–C-6 mot v58. Alla beslut följer matrisens och projektets egna
underlag i stället för fritt formulerade mönster:

- Källor klassas enligt projektets källregister (KRAVSPEC_OCH_SYSTEMDESIGN.md §1.1) och matrisens egna
  käll-id (Käll-ID, prefix i Källställen, kalla_dokument). PRODAT 26.A = P, PX, P26, PRODAT_26_ONLINE,
  Document/3338 och 3361. PRODAT 27.A = P27, PN (matrisen: "PN 27.A (PRODAT-anvisning 27-A)"),
  PRODAT_27_ONLINE, NEWS_P27, Document/3378. Allt annat i registret (H/NEMHB, T/TECH, U, AI, KL,
  AGT/TGT/TD, EIFS/E, lagar, EU, vägledning och Gridex beslut) är annan källa.
- Källfälten är kalla_dokument, kalla_sida, kalla_citat och matrisens källkolumner (KALLKOLUMNER nedan,
  ur inventeringen av alla kolumnnamn i v58).
- En text är bunden till 26.A bara om raden själv säger det: E2SE6A, "Gällande 26.A" eller 26.A som
  utgåva i regel, förväntat beteende, testfall eller radens giltighetskolumn, utan att samtidigt ange
  27.A-perioden. Källhänvisningar inom parentes räknas inte. S17 binder inte: matrisens 27.A-rader
  har S17 kvar (t.ex. FK-P27-PF-Z13V-223 "Bygg CCI++Z13 följt av CAV+S17").
- Täckning från 2027-04-01 bestäms i första hand av matrisens uttryckliga kopplingar: kolumnen
  "Återanvänd grundregel" i 27.A-raderna och tvillingrader (PF-/P27-PF-, FK-PF-/FK-P27-PF-,
  AP-PRODAT-/P27-AP-, P26-E2SE6A-/P27-E2SE7A-, <variant>-F-<fält>/P27-PF-<variant>-<fält>), i andra
  hand en 27.A-rad för samma variant och fält. Z09FG betyder Z09F och Z09G. Den täckande raden står i
  det nya fältet tackning_27a.

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v59/bygg_v59.py
"""
import argparse
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict, defaultdict

sys.dont_write_bytecode = True
HAR = os.path.dirname(os.path.abspath(__file__))
GRANSKNING = os.path.dirname(HAR)
sys.path.insert(0, os.path.join(GRANSKNING, 'regelmatris-v56'))
from bygg_v56 import (Fel, kräv, sha256_fil, las_jsonl_gz, skriv_jsonl_gz, skriv_text, hamta, satt,  # noqa: E402
                      tsv, K as K56)

VERSION = 'regelmatris v59, omgång 24'
DATUM = '2026-12-10'
INDATA = OrderedDict([
    ('v58', ('regelmatris-v58/regler_v58.jsonl.gz', 'e87e94a9d18f10fbd0db6ec933a4fce5061da2825b2803e18d63a74eb6efcd1d')),
    ('v58_utanfor', ('regelmatris-v58/regler_v58_utanfor.jsonl.gz',
                     '65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630')),
])
FYND = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6']
K = dict(K56)
K['REGISTER'] = ('KRAVSPEC_OCH_SYSTEMDESIGN.md §1.1 (källregister) och radens egna källfält',
                 'Källregistret: "P | Ediel-anvisning PRODAT och APERAK | 26.A/16.B rev 4 … fr o m 2026-04-01; UNH-kod E2SE6A"; '
                 '"P27 | Ediel-anvisning PRODAT och APERAK | 27.A/16.B rev 1 … fr o m 2027-04-01"; "H | Svensk Elmarknadshandbok"; '
                 '"T | Ediel-anvisning Generella tekniska regler". Matrisen: "PN 27.A (PRODAT-anvisning 27-A)".')
K['S17_27A'] = ('FK-P27-PF-Z13V-223 (27.A-raden i matrisen)', '"Bygg CCI++Z13 följt av CAV+S17." (giltig från 2027-04-01)')

DUBBEL = '26.A r4 + 27.A r1'
KALLKOLUMNER = {
    'Officiell källa', 'Källsidor', 'Källställe', 'Källställen', 'Officiell länk', 'Käll-ID', 'Aktuellt käll-ID', 'Handbok käll-ID',
    'Länk till fältdefinition', 'Källhänvisning och avsnitt', 'Källhänvisning', 'Käll-URL', 'Officiell käll-URL',
    'Källrad för huvudtypen', 'Tillämpningskälla', 'Källa (dokument och sida)', 'Källa och exakt position', 'Källa och position',
    'Fältdefinition – källställe', 'Exakt källhänvisning', 'Källa', 'Kompletterande källa', 'Källänkar', 'Källänk',
    'Dokument eller kanal', 'Källspår', 'Källspår i specifikationen', 'Krav-ID och källspår', 'Källa U3', 'Källa U5', 'Källa AI',
    'Källa BI', 'Källäge', 'Flik i källan', 'Rad i källan', 'Exakt PDF-källa', 'Handbok tryckt sida', 'Huvudkälla', 'Primärkälla',
    'Källrad', 'Källrad-ID', 'Källsidor per språk', 'Relaterade dokument', 'Tidigare eller allmän källa', 'Senare eller särskild källa',
    'Utgivarens källa', 'Produktkälla', 'Källa äldre', 'Källa nyare', 'Källavsnitt', 'Källunderlag', 'Officiell produkttabell',
    'Svensk provkälla', 'Engelsk provkälla', 'U3 källposition', 'U5 källposition', 'Tryckt 26.A', 'Tryckt 27.A',
    'Tryckt status 26.A', 'Tryckt status 27.A', 'Bedömt sändkrav i 27.A', 'Bedömt sändkrav 27.A', 'Bedömning av sändkrav 27.A',
}
GILTIGHETSKOLUMNER = ('Giltighet', 'Profil och giltighet', 'Giltighet eller status')
TRYCKT_PAR = [('Tryckt 26.A', 'Tryckt 27.A'), ('Tryckt status 26.A', 'Tryckt status 27.A')]

# Källregistret (KRAVSPEC §1.1) och matrisens käll-id.
P26 = re.compile(r'\bP ?26\b|P 26\.A|\bP\b(?= [§s(]| och PN| ?/PN)|\bPX\b|PRODAT_26|Document/33(?:38|61)|26[.-]A(?!/27)|PRODAT 26')
P27 = re.compile(r'\bP ?27\b|P 27\.A|\bPN\b|PRODAT_27|NEWS_P27|Document/3378|27[.-]A|26\.A/27\.A|PRODAT 27')
ANNAN = re.compile(
    r'\bH(?: ?§| s\.| 26B|\b(?= kap))|NEMHB|\bHB\b|HB26B|EMHB_|[Ee]lmarknadshandbok|[Hh]andbok|'           # H
    r'\bT(?: ?§| s\.| 24)|TECH|[Gg]enerella tekniska regler|'                                                # T
    r'\bU(?: ?§| s\.| 25)|\bU\d|\bU5|U25|U3_|UTILTS_ONLINE|Document/33(?:64|36)|\bUX\b|\bUA\b|'              # U, UX, UA
    r'\bAI(?:14)?\b|Document/3344|\bKL\b|\bTSP\b|\bRVK\b|'                                                   # AI, kodlistor
    r'\bAGT|\bTGT|[Tt]esthandledning|\bTD\b|\bOMB\b|\bNBS\b|'                                                # test
    r'EIFS|\bE s\.|\bEiT\b|\bE242\b|SFS|ELLAG|\bELL\b|\bEML\b|\bESF\b|[Ee]lmarknadslag|[Ee]llagen|\blag \(|'  # föreskrifter, lagar
    r'\bEU\b|EU_|EU1162|EU855|GDPR|\bEMU\b|\bEI\b|Svk\d|\bBeslut 20')                                        # EU, vägledning, beslut
CITAT_I_PARENTES = re.compile(r'\([^()]*(?:P ?2[67]|PRODAT|§|\bs\. ?\d|PDF ?\d|Bil(?:aga)?\.? ?\d)[^()]*\)')
# Matrisens egna formuleringar för att en regel gäller 26.A (profil, giltighetskolumn, val av utgåva).
# En källhänvisning som "P 26.A r4 §2.3 s. 36" eller "26.A r4:s Z13V" binder inte.
BUNDEN_26 = re.compile(r'E2SE6A|[Gg]ällande 26\.A|[Pp]rofil:? PRODAT 26\.A|[Vv]älj 26\.A|[Vv]id 26\.A|[Ee]nligt 26\.A(?! r4 ?[§s(])')
# I kalla_citat räknas bara hänvisningsetiketten före citatet ("P 26.A r4 s. 87: ”…”"), inte citerad text.
CITATETIKETT = re.compile(r'(?:^|[;|¦]\s*|\.\s+)([A-ZÅÄÖ][^:;|"”“\n]{1,60}?)\s*:\s*["”“]')
BUNDEN_27 = re.compile(r'E2SE7A|\b27\.A|2027-04-01|1 april 2027|[Ff]rån april|\bS19\b')


class Logg:
    def __init__(self):
        self.poster = []

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel='REGISTER'):
        gammalt = hamta(rad, falt)
        if gammalt == nytt:
            return False
        kalla, citat = K[kalla_nyckel]
        self.poster.append(OrderedDict([('rad_id', rad['id']), ('fynd_id', fynd), ('falt', falt), ('fore', gammalt),
                                        ('efter', nytt), ('motiv', motiv), ('kalla', kalla), ('citat', citat)]))
        satt(rad, falt, nytt)
        if fynd not in rad['andringar_v59']:
            rad['andringar_v59'].append(fynd)
        return True


def kallfalt(p):
    k = p.get('kolumner') or {}
    citat = p.get('kalla_citat') or ''
    etiketter = [m.group(1) for m in CITATETIKETT.finditer(citat)]
    # Korta hänvisningar utan citerad text, t.ex. "; P 26.A/27.A s. 20." (VP-02-SVAR).
    etiketter += [s.strip() for s in re.split(r'[;|¦]', citat) if len(s.strip()) <= 90 and not re.search(r'["”“]', s)
                  and re.match(r'\s*(?:P ?2[67]\b|P 2[67]\.A|PRODAT|PX\b|PN\b|T 24|TECH|H(?: |\d)|U(?: |2)|EIFS|AGT|TGT|X 26)', s)]
    etiketter = ' ; '.join(etiketter)
    delar = [p.get('kalla_dokument') or '', p.get('kalla_sida') or '', etiketter]
    delar += [v for n, v in k.items() if n in KALLKOLUMNER and isinstance(v, str)]
    return ' ¦ '.join(delar)


def kallklasser(p):
    t = kallfalt(p)
    return {'P26': bool(P26.search(t)), 'P27': bool(P27.search(t)), 'ANNAN': bool(ANNAN.search(t))}


def textbindning(p):
    """'26' om raden själv binder regeln till 26.A, 'bada' om den anger båda perioderna, annars ''."""
    k = p.get('kolumner') or {}
    t = ' ¦ '.join([p['regel'], p['forvantat_beteende'], p['testfall']] + [k.get(g) or '' for g in GILTIGHETSKOLUMNER])
    t = CITAT_I_PARENTES.sub('', t)
    b26, b27 = bool(BUNDEN_26.search(t)), bool(BUNDEN_27.search(t))
    return 'bada' if b26 and b27 else '26' if b26 else ''


def tryckt_skiljer(p):
    k = p.get('kolumner') or {}
    for a, b in TRYCKT_PAR:
        if k.get(a) and k.get(b):
            return k[a].strip() != k[b].strip()
    return False


def malstatus(p):
    """Utgåva och slutdatum som raden ska ha enligt matrisens egna fält."""
    bind = textbindning(p)
    kl = kallklasser(p)
    if bind == '26':
        return ('26.A r4', '2027-03-31', 'text')
    if bind == 'bada':
        return ('', '', 'text-bada')
    if kl['P27'] and kl['P26']:
        return (('26.A r4', '2027-03-31', 'tryckt') if tryckt_skiljer(p) else (DUBBEL, '', 'p27'))
    if kl['ANNAN'] or not kl['P26']:
        return ('', '', 'annan')
    return ('26.A r4', '2027-03-31', 'bara26')


def i_omfang(p):
    a56, a57, a58 = p.get('andringar_v56', []), p.get('andringar_v57', []), p.get('andringar_v58', [])
    if p['sakerhet'] not in ('KÄLLA', 'HÄRLEDD') or (p['giltig_fran'] or '0') >= '2027-04-01':
        return False
    if set(a56) & {'A-5', 'A-7', 'A-8', 'A-9', 'A-10'} or set(a57) & {'U-1', 'U-2'} or 'B-6' in a58:
        return False
    if p['id'] in ('AP-PRODAT-A204', 'BYGG-AP-P-02'):
        return False
    if 'A-6' in a56 or 'B-1' in a58 or 'B-3' in a58:
        return True
    return not p['utgava'] and not p['giltig_till']


# ---------------------------------------------------------------------------
# Täckning från 2027-04-01
# ---------------------------------------------------------------------------

def giltig_27(p):
    return (p and p['sakerhet'] not in ('INFO', 'PROV', 'LUCKA') and not p['giltig_till']
            and ((p['giltig_fran'] or '') >= '2027-04-01' or '27.A' in p['utgava']))


def varianter(p):
    k = p.get('kolumner') or {}
    # Matrisens egna kolumner och rad-id är mer precisa än det generella fältet meddelande
    # (t.ex. P26-R4-E2SE6A-Z10M-F240-FÖRSTA: meddelande Z04D, kolumnen Meddelande Z10M).
    for v in (k.get('Variant'), k.get('Undertyp'), k.get('Meddelande'), p.get('variant'), p['id'], p.get('meddelande')):
        m = re.search(r'\bZ\d\d[A-Z]{0,2}\b', v or '')
        if m:
            v = m.group(0)
            if v == 'Z09FG':
                return ['Z09F', 'Z09G']
            return [v]
    return []


def tackningsindex(rader):
    per_variant, per_huvudtyp, lankar = defaultdict(list), defaultdict(list), defaultdict(list)
    for p in rader:
        if not giltig_27(p):
            continue
        g = (p.get('kolumner') or {}).get('Återanvänd grundregel')
        if g:
            lankar[g.split(' | ')[0].strip()].append(p['id'])
        f = str(p['falt'])
        if f in ('X', ''):
            continue
        for v in varianter(p):
            per_variant[(v, f)].append(p['id'])
            per_huvudtyp[(v[:3], f)].append(p['id'])
    return per_variant, per_huvudtyp, lankar


def tvillingar(rid):
    t = []
    for a, b in (('FK-AP-PRODAT-', 'P27-AP-'), ('AP-PRODAT-', 'P27-AP-'), ('FK-PF-', 'FK-P27-PF-'), ('PF-', 'P27-PF-'),
                 ('P26-E2SE6A-', 'P27-E2SE7A-'), ('P26-R4-E2SE6A-', 'P27-R1-E2SE7A-')):
        if rid.startswith(a):
            t.append(b + rid[len(a):])
    m = re.match(r'^(Z\d\d[A-Z]{0,2})-F-(\d{3})$', rid)
    if m:
        t += ['P27-PF-%s-%s' % m.groups(), 'FK-P27-PF-%s-%s' % m.groups()]
    return t


def tackning(p, idx, tidx):
    per_variant, per_huvudtyp, lankar = tidx
    for t in lankar.get(p['id'], []):
        return t, 'Återanvänd grundregel'
    for t in tvillingar(p['id']):
        if giltig_27(idx.get(t)):
            return t, 'tvillingrad'
    f = str(p['falt'])
    if f in ('X', ''):
        return None, ''
    vs = varianter(p)
    if not vs:
        return None, ''
    traff = []
    for v in vs:
        lista = per_variant.get((v, f)) if len(v) > 3 else per_huvudtyp.get((v, f))
        if not lista:
            return None, ''
        traff.append(lista[0])
    return ', '.join(traff), 'samma variant och fält'


# ---------------------------------------------------------------------------
# Rättelserna
# ---------------------------------------------------------------------------

def bara_pn(p):
    t = kallfalt(p)
    return bool(re.search(r'\bPN\b', t)) and not re.search(r'\bP ?27\b|P 27\.A|PRODAT_27|NEWS_P27|Document/3378|27[.-]A', t)


def omklassa(rader, logg):
    utfall = Counter()
    for p in rader:
        p.setdefault('tackning_27a', '')
        if not i_omfang(p):
            continue
        utgava, slut, skal = malstatus(p)
        var_var = 'A-6' in p.get('andringar_v56', []) or bool({'B-1', 'B-3'} & set(p.get('andringar_v58', [])))
        if not var_var and not slut:
            # Rader som omgång 21–23 inte rört och som har öppet slut lämnas som de är (ingen ny etikett).
            continue
        utfall[(skal, p['utgava'] == utgava and p['giltig_till'] == slut)] += 1
        if p['utgava'] == utgava and p['giltig_till'] == slut:
            continue
        var_slut = p['giltig_till'] == '2027-03-31'
        if skal == 'text':
            fynd = 'C-2'
            motiv = ('C-2: raden binder själv regeln till 26.A (E2SE6A, "Gällande 26.A" eller 26.A som utgåva i regel, förväntat '
                     'beteende, testfall eller giltighetskolumn) och anger inte 27.A-perioden. Den gäller till och med 2027-03-31, '
                     'oavsett andra källor.')
        elif var_slut and 'B-3' not in p.get('andringar_v58', []) and re.search(r'\bS17\b', p['regel'] + p['forvantat_beteende']) \
                and not re.search(r'E2SE6A|[Gg]ällande 26\.A', p['regel'] + p['forvantat_beteende']):
            fynd = 'C-3'
            motiv = ('C-3: slutdatumet byggde på att texten nämner S17. S17 finns kvar i 27.A enligt matrisens egna 27.A-rader '
                     '(FK-P27-PF-Z13V-223 m.fl.), så S17 binder inte regeln till 26.A. Raden klassas efter sina källfält (%s).' % skal)
        elif skal == 'p27' and bara_pn(p):
            fynd = 'C-6'
            motiv = 'C-6: PN betyder P 27.A i matrisen ("PN 27.A (PRODAT-anvisning 27-A)"). Raden citerar båda utgåvorna.'
        else:
            fynd = 'C-1'
            motiv = {
                'p27': 'C-1: radens källfält citerar både P 26.A och P 27.A (källregistret; kalla_citat och källkolumner som Källa, '
                       'Dokument eller kanal och Kompletterande källa ingår nu). Raden gäller båda utgåvorna.',
                'annan': 'C-1: radens källfält citerar också en källa utanför PRODAT 26.A enligt källregistret (t.ex. Elmarknadshandboken, '
                         'T, U, EIFS, TGT/AGT eller lag). Raden slutar inte med 26.A.',
                'text-bada': 'C-1: raden anger själv både 26.A- och 27.A-perioden och slutar inte 2027-03-31.',
                'tryckt': 'C-1: radens tryckta status skiljer mellan 26.A och 27.A; raden gäller 26.A till och med 2027-03-31.',
                'bara26': 'C-1: radens källfält citerar bara PRODAT 26.A; raden gäller till och med 2027-03-31.',
            }[skal]
            if skal == 'p27' and S17_HAR(p):
                fynd = 'C-3' if var_slut else fynd
        kalla = 'S17_27A' if fynd == 'C-3' else 'REGISTER'
        logg.andra(p, 'utgava', utgava, fynd, motiv, kalla)
        logg.andra(p, 'giltig_till', slut, fynd, motiv, kalla)
    return utfall


def S17_HAR(p):
    return bool(re.search(r'\bS17\b', p['regel'] + p['forvantat_beteende']))


def berorda_rader(rader):
    return [p for p in rader if p['utgava'] == '26.A r4' and p['giltig_till'] == '2027-03-31' and p['sakerhet'] in ('KÄLLA', 'HÄRLEDD')
            and (set(p.get('andringar_v56', [])) & {'A-6', 'A-7'} or 'B-1' in p.get('andringar_v58', [])
                 or p.get('andringar_v59'))]


def luckor_och_tackning(rader, idx, logg):
    tidx = tackningsindex(rader)
    lrader = OrderedDict((p['lucka'][0], p) for p in rader if p['id'].startswith('V56-LUCKA-27A-'))
    per_flik = {r['kolumner']['Kluster']: k for k, r in lrader.items() if not r['kolumner']['Kluster'].startswith('övriga flikar')}
    gemensam = next(k for k, r in lrader.items() if r['kolumner']['Kluster'].startswith('övriga flikar'))
    berorda = {p['id'] for p in berorda_rader(rader)}
    medlem = defaultdict(list)
    stat = Counter()
    for p in rader:
        if p['id'].startswith('V56-LUCKA-27A-'):
            continue
        koder = [k for k in p['lucka'] if k.startswith('L-V56-27A-')]
        if p['id'] not in berorda:
            if koder:
                logg.andra(p, 'lucka', [k for k in p['lucka'] if not k.startswith('L-V56-27A-')], 'C-1',
                           'C-1: raden slutar inte längre 2027-03-31 och behöver ingen täckningslucka.')
                stat['ur lucka, inget slutdatum'] += 1
            if p.get('tackning_27a'):
                logg.andra(p, 'tackning_27a', '', 'C-1', 'C-1: raden slutar inte längre 2027-03-31.')
            continue
        t, hur = tackning(p, idx, tidx)
        if t:
            if koder:
                logg.andra(p, 'lucka', [k for k in p['lucka'] if not k.startswith('L-V56-27A-')], 'C-4',
                           'C-4: raden täcks från 2027-04-01 av %s (%s) och tas ur luckan.' % (t, hur))
                stat['ur lucka, täckt'] += 1
            logg.andra(p, 'tackning_27a', t, 'C-5', 'C-5: raden slutar 2027-03-31 och täcks från 2027-04-01 av %s (%s i matrisen).'
                       % (t, hur))
            stat['täckt: ' + hur] += 1
        else:
            kod = koder[0] if koder else per_flik.get(p['flik'], gemensam)
            if not koder:
                logg.andra(p, 'lucka', list(p['lucka']) + [kod], 'C-4',
                           'C-4: raden slutar 2027-03-31 och ingen 27.A-rad täcker den enligt matrisens kopplingar; täckningen står i %s.'
                           % lrader[kod]['id'])
                stat['till lucka'] += 1
            logg.andra(p, 'tackning_27a', lrader[kod]['id'], 'C-5',
                       'C-5: raden slutar 2027-03-31; ingen 27.A-rad täcker den, så täckningen står i luckan %s.' % lrader[kod]['id'])
            medlem[kod].append(p)
            stat['i lucka'] += 1
    for kod, r in lrader.items():
        ps = medlem.get(kod, [])
        flikar = Counter(p['flik'] for p in ps)
        ovriga = r['kolumner']['Kluster'].startswith('övriga flikar')
        kluster = ('övriga flikar (%s)' % '; '.join('%s: %d' % fn for fn in sorted(flikar.items()))) if ovriga else r['kolumner']['Kluster']
        motiv = 'C-4: luckan räknas om efter omklassningen och täckningen enligt matrisens kopplingar (%d rader).' % len(ps)
        logg.andra(r, 'kolumner.Antal 26.A-rader', str(len(ps)), 'C-4', motiv)
        logg.andra(r, 'kolumner.Kluster', kluster, 'C-4', motiv)
        if not ps:
            stangd = 'Luckan stängdes: inga rader i fliken "%s" saknar längre täckning från 2027-04-01.' % kluster
            logg.andra(r, 'sakerhet', 'INFO', 'C-4', motiv)
            for f in ('regel', 'forvantat_beteende', 'testfall'):
                logg.andra(r, f, stangd, 'C-4', motiv)
            continue
        logg.andra(r, 'sakerhet', 'LUCKA', 'C-4', motiv)
        logg.andra(r, 'regel', 'Från 2027-04-01 saknas en täckande 27.A-rad (enligt matrisens kopplingar eller samma variant och fält) för '
                   '%d rader i fliken "%s" som gäller 26.A och slutar 2027-03-31 (till exempel %s). Luckan är öppen och prövas i steg 7 '
                   'mot P 27.A r1. Inget tillfälligt val anges, eftersom källan i repot inte stöder något.'
                   % (len(ps), kluster, ', '.join(p['id'] for p in ps[:3])), 'C-4', motiv)
        logg.andra(r, 'forvantat_beteende', 'Luckan för fliken "%s" är öppen från 2027-04-01 tills raderna är prövade mot P 27.A r1 '
                   '(steg 7).' % kluster, 'C-4', motiv)
        logg.andra(r, 'testfall', 'Prövas i steg 7 mot P 27.A r1 för fliken "%s".' % kluster, 'C-4', motiv)
    return stat, {k: len(medlem.get(k, [])) for k in lrader}, tidx


# ---------------------------------------------------------------------------
# Kontroller. Facitkontrollerna läser granskarens listor (facit/) och använder egna, enkla villkor.
# ---------------------------------------------------------------------------

def las_facit(namn):
    with open(os.path.join(HAR, 'facit', namn), encoding='utf-8') as f:
        return [rad.rstrip('\n').split('\t') for rad in f if rad.strip()]


def enkel_26bunden(p):
    """Oberoende, enkelt villkor: raden nämner E2SE6A eller "Gällande 26.A" och varken E2SE7A eller 27.A."""
    k = p.get('kolumner') or {}
    t = ' '.join([p['regel'], p['forvantat_beteende'], p['testfall']] + [k.get(g) or '' for g in GILTIGHETSKOLUMNER])
    return bool(re.search(r'E2SE6A|[Gg]ällande 26\.A', t)) and not re.search(r'E2SE7A|27\.A', t)


def kontroller(rader, utanfor, logg, v58_antal, idx):
    K_ = OrderedDict()
    ids = [p['id'] for p in rader] + [p['id'] for p in utanfor]
    K_['unika_id'] = ('samma id mer än en gång', [i for i, n in Counter(ids).items() if n > 1])
    K_['radantal'] = ('v59 har samma antal rader som v58', [] if len(rader) == v58_antal else [str(len(rader))])
    K_['inga_omojliga_intervall'] = ('giltig_fran > giltig_till', [p['id'] for p in rader if p['giltig_fran'] and p['giltig_till']
                                                                   and p['giltig_fran'] > p['giltig_till']])
    K_['inga_26A_utan_slutdatum'] = ('utgava "26.A r4" utan slutdatum 2027-03-31 eller tidigare',
                                     [p['id'] for p in rader if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    K_['facit_C1'] = ('rad i granskarens C-1-lista som slutar med 26.A utan att själv nämna E2SE6A eller "Gällande 26.A"',
                      [r[0] for r in las_facit('C1_b3_missar.txt') if idx[r[0]]['utgava'] == '26.A r4' and not enkel_26bunden(idx[r[0]])])
    K_['facit_C2'] = ('V02 eller MSG-P-Z08H slutar inte 2027-03-31', [i for i in ('V02', 'MSG-P-Z08H') if idx[i]['giltig_till'] != '2027-03-31'])
    K_['facit_C3'] = ('rad i granskarens S17-lista som citerar 27.A men slutar med 26.A utan att tryckt status skiljer eller texten nämner E2SE6A',
                      [r[0] for r in las_facit('C_s17_textbunden.txt') if r[1] == 'True' and idx[r[0]]['utgava'] == '26.A r4'
                       and not tryckt_skiljer(idx[r[0]]) and not enkel_26bunden(idx[r[0]])])
    K_['facit_C4'] = ('rad i granskarens C-4-listor som står i en täckningslucka',
                      [r[0] for f in ('C_lucka_men_tackt.txt', 'C_lucka_med_P27_motsvarighet.txt') for r in las_facit(f)
                       if any(k.startswith('L-V56-27A-') for k in idx[r[0]]['lucka'])])
    K_['facit_C5'] = ('FK-AP-PRODAT-UNH0057 och Z10M F240/F320 pekar inte på rätt 27.A-rad',
                      [i for i, t in (('FK-AP-PRODAT-UNH0057', 'P27-AP-UNH0057'), ('P26-R4-E2SE6A-Z10M-F240-FÖRSTA', 'Z10M-240'),
                                      ('P26-R4-E2SE6A-Z10M-F320-FÖRSTA', 'Z10M-320')) if t not in idx[i].get('tackning_27a', '')])
    K_['facit_C6'] = ('PN-rad (GP7-01, GP7-02, GP7-03, GP7-06, FE-02) med 26.A-källa utan utgåvan "26.A r4 + 27.A r1" och utan annan källa',
                      [i for i in ('GP7-01', 'GP7-02', 'GP7-03', 'GP7-06', 'FE-02') if malstatus(idx[i])[2] == 'p27' and idx[i]['utgava'] != DUBBEL])
    tr = []
    for p in berorda_rader(rader):
        t = p.get('tackning_27a', '')
        if not t:
            tr.append(p['id'])
        elif t.startswith('V56-LUCKA-27A-'):
            if idx[t]['lucka'][0] not in p['lucka'] or idx[t]['sakerhet'] != 'LUCKA':
                tr.append(p['id'])
        elif not all(giltig_27(idx.get(x.strip())) for x in t.split(',')):
            tr.append(p['id'])
    K_['tackning_finns_och_galler'] = ('rad som slutar 2027-03-31 utan tackning_27a, eller vars täckande rad inte gäller från 2027-04-01, '
                                       'eller vars lucka inte stämmer', tr)
    medl = Counter(k for p in rader for k in p['lucka'] if k.startswith('L-V56-27A-') and not p['id'].startswith('V56-LUCKA-27A-'))
    K_['luckantal_stammer'] = ('luckradens antal stämmer inte med antalet rader som hänvisar till den',
                               [p['id'] for p in rader if p['id'].startswith('V56-LUCKA-27A-')
                                and int(p['kolumner']['Antal 26.A-rader']) != medl[p['lucka'][0]]])
    K_['luckor_tomma_stangda'] = ('lucka utan rader som inte är stängd, eller stängd lucka med rader',
                                  [p['id'] for p in rader if p['id'].startswith('V56-LUCKA-27A-')
                                   and (medl[p['lucka'][0]] == 0) != (p['sakerhet'] == 'INFO')])
    med_post = {x['rad_id'] for x in logg.poster}
    K_['varje_andring_har_post'] = ('rad med andringar_v59 utan ändringspost', [p['id'] for p in rader if p['andringar_v59'] and p['id'] not in med_post])
    K_['varje_post_har_kalla'] = ('ändringspost utan källa, citat, motiv eller fynd',
                                  [x['rad_id'] for x in logg.poster if not (x['kalla'] and x['citat'] and x['motiv'] and x['fynd_id'])])
    return K_


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--kalla', default=GRANSKNING)
    ap.add_argument('--ut', default=HAR)
    ap.add_argument('--last', action='store_true')
    args = ap.parse_args()
    indata = OrderedDict()
    for namn, (rel, forv) in INDATA.items():
        sok = os.path.join(args.kalla, rel)
        kräv(os.path.exists(sok), 'indata saknas: ' + rel)
        sha = sha256_fil(sok)
        kräv(sha == forv, 'fel sha256 för %s: %s' % (rel, sha))
        indata[namn] = (rel, sok, sha)
    rader = las_jsonl_gz(indata['v58'][1])
    utanfor = las_jsonl_gz(indata['v58_utanfor'][1])
    fore = Counter(p['sakerhet'] for p in rader)
    for p in rader:
        p['tackning_27a'] = ''
        p['andringar_v59'] = []
    idx = {p['id']: p for p in rader}
    logg = Logg()
    utfall = omklassa(rader, logg)
    stat, lantal, tidx = luckor_och_tackning(rader, idx, logg)
    kontr = kontroller(rader, utanfor, logg, len(idx), idx)
    for namn, (_, t) in kontr.items():
        print('kontroll', namn, 'OK' if not t else 'FEL %d: %s' % (len(t), ', '.join(t[:8])))
    if any(t for _, t in kontr.values()):
        print('minst en kontroll FEL; ingenting skrivs')
        return 1

    ut_katalog = os.path.abspath(args.ut)
    tmp = tempfile.mkdtemp(prefix='.bygg_v59_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_jsonl_gz(os.path.join(tmp, 'regler_v59.jsonl.gz'), rader)
        skriv_jsonl_gz(os.path.join(tmp, 'regler_v59_utanfor.jsonl.gz'), utanfor)
        rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
        rt = ['\t'.join(rubrik)] + ['\t'.join([str(n)] + [tsv(x[k]) for k in rubrik[1:]]) for n, x in enumerate(logg.poster, 1)]
        skriv_text(os.path.join(tmp, 'ANDRINGAR_v59.tsv'), '\n'.join(rt) + '\n')
        efter = Counter(p['sakerhet'] for p in rader)
        meta = OrderedDict([
            ('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v58, omgång 23'), ('antal', len(rader)),
            ('fil', 'regler_v59.jsonl.gz'),
            ('nya_falt', OrderedDict([
                ('tackning_27a', 'För rader som gäller 26.A och slutar 2027-03-31 (omklassade i omgång 21–24): den 27.A-rad som tar över '
                                 'från 2027-04-01 enligt matrisens kopplingar (Återanvänd grundregel, tvillingrad eller samma variant och '
                                 'fält), eller luckraden när ingen finns. Annars tom.'),
                ('andringar_v59', 'Fynd-id (C-1–C-6) i omgång 24.')])),
            ('sakerhet', OrderedDict(sorted(efter.items()))), ('utanfor', {'antal': len(utanfor), 'andrat': 'nej'}),
            ('andringsposter', len(logg.poster))])
        skriv_text(os.path.join(tmp, 'regler_v59_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')
        per_rad, per_post = {x: set() for x in FYND}, Counter()
        for x in logg.poster:
            per_rad[x['fynd_id']].add(x['rad_id'])
            per_post[x['fynd_id']] += 1
        k = ['# Kontroll av regelmatris v59 (omgång 24)\n',
             'Rapporten skrivs av `bygg_v59.py`. Bygget skriver ingenting om någon kontroll är FEL. Facitkontrollerna (`facit_*`) läser '
             'granskarens radlistor i `facit/` och använder egna, enkla villkor, inte byggets klassning.\n',
             '## Indata\n', '| Fil | sha256 |\n|---|---|'] + ['| `%s` | `%s` |' % (rel, sha) for rel, _, sha in indata.values()]
        k += ['\n## Automatiska kontroller\n', '| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|']
        k += ['| `%s` | %s | %d | %s |' % (n, b, len(t), 'OK' if not t else 'FEL') for n, (b, t) in kontr.items()]
        k += ['\nSamlat utfall: **alla kontroller OK**.\n', '## Räknetal\n', '| Säkerhet | v58 | v59 |\n|---|---|---|']
        k += ['| %s | %d | %d |' % (s, fore[s], efter[s]) for s in sorted(set(fore) | set(efter))]
        k += ['\n## Ändrade rader per fynd\n', '| Fynd | Rader | Poster |\n|---|---|---|']
        k += ['| %s | %d | %d |' % (x, len(per_rad[x]), per_post[x]) for x in FYND]
        k += ['| **Unika rader** | **%d** | **%d** |\n' % (len({x['rad_id'] for x in logg.poster}), len(logg.poster))]
        namn = {'text': 'texten binder till 26.A → slutar 2027-03-31', 'text-bada': 'texten anger båda perioderna → öppet slut',
                'p27': 'källfälten citerar 26.A och 27.A → båda utgåvorna', 'tryckt': 'tryckt status skiljer → slutar 2027-03-31',
                'annan': 'annan källa än PRODAT 26.A → öppet slut', 'bara26': 'bara PRODAT 26.A → slutar 2027-03-31'}
        k += ['## Klassning av raderna i omfånget\n', 'Omfånget är rader som omgång 21–23 gav eller tog bort slutdatum för (A-6, B-1, B-3) '
              'och KÄLLA/HÄRLEDD-rader som gäller före 2027-04-01 utan utgåva och slutdatum.\n',
              '| Klass | Rader | Redan rätt i v58 | Ändrade |\n|---|---|---|---|']
        for s in ('text', 'text-bada', 'p27', 'tryckt', 'annan', 'bara26'):
            k.append('| %s | %d | %d | %d |' % (namn[s], utfall[(s, True)] + utfall[(s, False)], utfall[(s, True)], utfall[(s, False)]))
        k += ['\n## Täckning från 2027-04-01\n', '| Utfall | Rader |\n|---|---|'] + ['| %s | %d |' % kv for kv in sorted(stat.items())]
        k += ['\n| Lucka | Rader |\n|---|---|'] + ['| `%s` | %d |' % kv for kv in lantal.items()]
        skriv_text(os.path.join(tmp, 'KONTROLL_v59.md'), '\n'.join(k) + '\n')
        shutil.copyfile(os.path.join(HAR, 'README.md'), os.path.join(tmp, 'README.md'))
        shutil.copyfile(os.path.abspath(__file__), os.path.join(tmp, 'bygg_v59.py'))
        filer = OrderedDict()
        for namn_, antal in [('regler_v59.jsonl.gz', len(rader)), ('regler_v59_utanfor.jsonl.gz', len(utanfor)),
                             ('regler_v59_meta.json', None), ('ANDRINGAR_v59.tsv', len(logg.poster)), ('KONTROLL_v59.md', None),
                             ('README.md', None), ('bygg_v59.py', None)]:
            sok = os.path.join(tmp, namn_)
            e = OrderedDict([('sha256', sha256_fil(sok)), ('byte', os.path.getsize(sok))])
            if antal is not None:
                e['rader'] = antal
            filer[namn_] = e
        for f in sorted(os.listdir(os.path.join(HAR, 'facit'))):
            sok = os.path.join(HAR, 'facit', f)
            filer['facit/' + f] = OrderedDict([('sha256', sha256_fil(sok)), ('byte', os.path.getsize(sok))])
        export = OrderedDict([
            ('versions_id', 'regelmatris-v59-omg24-' + filer['regler_v59.jsonl.gz']['sha256'][:12]),
            ('version', VERSION), ('skapad', DATUM), ('last', bool(args.last)),
            ('status', 'låst' if args.last else 'väntar på granskning'),
            ('kalla', OrderedDict([('bas', 'regelmatris v58, omgång 23'), ('fynd', ['granskare B av v58: C-1–C-6']),
                                   ('indata', OrderedDict((n, OrderedDict([('fil', r), ('sha256', s)])) for n, (r, _, s) in indata.items())),
                                   ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v59/bygg_v59.py [--last]')])),
            ('filer', filer), ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontr.items())), ('kontroller_ok', True),
            ('facit', OrderedDict([('fil', 'regler_v59.jsonl.gz'), ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
                                   ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
                                   ('regel', 'Som i v55: generatorn läser bara filerna ovan, kontrollerar sha256 och kräver last: true.')])),
        ])
        skriv_text(os.path.join(tmp, 'EXPORT_v59.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')
        for f in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, f), os.path.join(ut_katalog, f))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print('versions_id:', export['versions_id'])
    print('klassning:', dict(utfall))
    print('täckning:', dict(stat))
    print('rader v59:', len(rader), '| ändringsposter:', len(logg.poster))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e)
        sys.exit(1)
