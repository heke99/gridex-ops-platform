#!/usr/bin/env python3
"""Bygger regelmatris v58 (omgång 23) ur regelmatris v57.

Omgång 23 rättar granskare B:s fynd B-1–B-6 mot v57:

- B-1 och B-3: urvalet "bara 26.A som källa" (A-6 i omgång 21) görs om. Mönstret för annan källa
  träffade "Bilaga" (lag), och urvalet läste bara kalla_sida och kalla_dokument. Nu läses också
  radens källkolumner (Källställen, Källsidor, Tryckt 26.A/27.A, Officiell källa …). Rader som
  saknades får slutdatum 2027-03-31; rader som A-6 gav slutdatum fast de citerar 27.A med samma
  tryckta status, eller har annan källa än PRODAT, får tillbaka öppet slut.
- B-4 och B-5: täckningen från 2027-04-01 räknas bara när en 27.A-rad gäller samma variant och fält
  (eller samma huvudtyp när raden saknar variant). Rader utan sådan rad står i en lucka; rader med
  sådan rad tas ur luckan.
- B-2: fält 316 i Z09B/Z09D/Z09F/Z09G (används inte i varianten) får tillbaka texten från v56 (N05);
  Z06E-F-316 och Z09E-F-316 (sändkrav R) får R-texten.
- B-6: S19-rader som saknade giltig_fran får 2027-04-01.

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v58/bygg_v58.py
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
sys.path.insert(0, os.path.join(GRANSKNING, 'regelmatris-v57'))
from bygg_v56 import (Fel, kräv, sha256_fil, las_jsonl_gz, skriv_jsonl_gz, skriv_text, hamta, satt,  # noqa: E402
                      textfalt, radtext, tsv, jamfor_ap, GAMMAL_316, NY_316, K as K56)
from bygg_v57 import NY_316_D  # noqa: E402

VERSION = 'regelmatris v58, omgång 23'
DATUM = '2026-12-10'
INDATA = OrderedDict([
    ('v57', ('regelmatris-v57/regler_v57.jsonl.gz', '99e4bb8908362ef72cd5ec4bf178091e2c80775c75efde803dbb668a3146a288')),
    ('v57_utanfor', ('regelmatris-v57/regler_v57_utanfor.jsonl.gz',
                     '65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630')),
])
FYND = ['B-1', 'B-2', 'B-3', 'B-4', 'B-5', 'B-6']
K = dict(K56)

KALLA_26 = re.compile(r'26\.A|P26\b|PRODAT_26|PRODAT 26|Document/3338')
KALLA_27 = re.compile(r'27\.A|P27\b|PRODAT_27|PRODAT 27|Document/3378')
KALLA_ANNAN = re.compile(r'T 24|TECH|U 25|UTILTS_|H 26|\bHB\b|Handbok|NEMHB|EIFS|SFS|ELLAG|\bTGT\b|\bAGT\b|\blag\b|[Ll]agen\b|'
                         r'[Ee]lmarknadslag|\bEU\b|\bE s\.|\bPN\b|Svk\d')
TEXT_UTGAVA = re.compile(r'E2SE6A|E2SE7A|\bS17\b|\bS19\b|26\.A|27\.A|2027-0[4-9]|1 april 2027|1 juli 2027')
KALLKOLUMN = re.compile(r'(?i)källställ|källsid|källhänv|källa och|källa \(|källrad|källänk|käll-url|käll-id|exakt käll|officiell|länk|tryckt (status )?2[67]|bedömt sändkrav|bedömning av sändkrav')
DUBBEL = '26.A r4 + 27.A r1'
B6 = ['FT-16', 'FT-16-GRIDEX', 'V29-S19-21', 'SENERGI-K-Z13S-Z03', 'ENERGI-QUARTER', 'V48-U11-SVAR']
B6_UNDANTAG = {'BD-05': 'den allmänna regeln gäller före 2027-04-01; S19-meningen är daterad i texten',
               'KRAV-09923FF-SVAR': 'texten daterar själv S19 till 27.A (2027-04-01)'}
B2_N05 = ['Z09B-F-316', 'Z09D-F-316', 'Z09F-F-316', 'Z09G-F-316']
B2_R = ['Z06E-F-316', 'Z09E-F-316']
AP_DUBBEL = OrderedDict([('AP-PRODAT-A204', 'A204'), ('BYGG-AP-P-02', 'A204')])


class Logg:
    def __init__(self):
        self.poster = []

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel='GILTIG'):
        gammalt = hamta(rad, falt)
        if gammalt == nytt:
            return False
        kalla, citat = K[kalla_nyckel]
        self.poster.append(OrderedDict([('rad_id', rad['id']), ('fynd_id', fynd), ('falt', falt), ('fore', gammalt),
                                        ('efter', nytt), ('motiv', motiv), ('kalla', kalla), ('citat', citat)]))
        satt(rad, falt, nytt)
        if fynd not in rad['andringar_v58']:
            rad['andringar_v58'].append(fynd)
        return True


def kalltext(p):
    """Källa ur kalla_sida, kalla_dokument och radens källkolumner."""
    k = [v for n, v in (p.get('kolumner') or {}).items() if isinstance(v, str) and KALLKOLUMN.search(n)]
    return ' '.join([p['kalla_sida'] or '', p['kalla_dokument'] or ''] + k)


def tryckt_lika(p):
    k = p['kolumner']
    a = [v for n, v in k.items() if re.search(r'(?i)tryckt', n) and '26' in n]
    b = [v for n, v in k.items() if re.search(r'(?i)tryckt', n) and '27' in n]
    if not a or not b:
        return None
    return a[0].strip() == b[0].strip()


def kallkolumn_27(p):
    for n, v in (p.get('kolumner') or {}).items():
        if isinstance(v, str) and KALLKOLUMN.search(n) and KALLA_27.search(v):
            return n
    return None


def bedom(p):
    """Klass för en KÄLLA/HÄRLEDD-rad: '26' (bara 26.A), 'bada' (27.A belagd med lika status), 'annan' eller None."""
    t = kalltext(p)
    if not KALLA_26.search(t):
        return None
    if KALLA_ANNAN.search(t):
        return 'annan'
    if KALLA_27.search(t):
        lika = tryckt_lika(p)
        if lika is False:
            return '26-skiljer'
        if TEXT_UTGAVA.search(p['regel'] + ' ' + p['forvantat_beteende'] + ' ' + p['testfall']):
            return '26-textbunden'
        return 'bada'
    if TEXT_UTGAVA.search(p['regel'] + ' ' + p['forvantat_beteende'] + ' ' + p['testfall']):
        return '26-textbunden'
    return '26'


def variant(p):
    k = p.get('kolumner') or {}
    for v in (k.get('Variant'), k.get('Undertyp'), p.get('variant'), p.get('meddelande'), p['id']):
        m = re.search(r'\bZ\d\d[A-Z]{0,2}\b|APERAK|CONTRL', v or '')
        if m:
            return m.group(0)
    return ''


def tackningsindex(rader):
    idx = defaultdict(list)
    for p in rader:
        if p['sakerhet'] in ('INFO', 'PROV', 'LUCKA') or p['giltig_till'] or str(p['falt']) in ('X', ''):
            continue
        if (p['giltig_fran'] or '') >= '2027-04-01' or '27.A' in p['utgava']:
            v = variant(p)
            idx[(v, str(p['falt']))].append(p['id'])
            idx[(v[:3], str(p['falt']), 'huvudtyp')].append(p['id'])
    return idx


def tackning(p, idx):
    v, f = variant(p), str(p['falt'])
    if f in ('X', '') or not v:
        return None
    if len(v) > 3 and v.startswith('Z'):
        t = idx.get((v, f))
    else:
        t = idx.get((v[:3], f, 'huvudtyp'))
    return t[0] if t else None


def b2(idx, logg, v56idx):
    for rid in B2_N05:
        p, gammal = idx[rid], v56idx[rid]
        for f in textfalt(p):
            if isinstance(hamta(p, f), str) and NY_316_D in hamta(p, f):
                logg.andra(p, f, hamta(gammal, f), 'B-2',
                           'B-2: fältet används inte i varianten (Bedömt sändkrav i 27.A: – · Utelämna; radens citat: obligatoriskt i '
                           'Z01–Z06E, Z08, Z09E, Z13–Z18, inte Z09B/D/F/G). Ett sådant fält ger aldrig negativ APERAK (N05); texten från '
                           'v56 återställs, som i övriga rader för fält 316 i samma varianter.', 'BIL4')
    for rid in B2_R:
        p = idx[rid]
        for f in textfalt(p):
            v = hamta(p, f)
            if isinstance(v, str) and NY_316_D in v:
                logg.andra(p, f, v.replace(NY_316_D, NY_316), 'B-2',
                           'B-2: varianten har sändkrav R (kolumnen Bedömt sändkrav), så R-texten gäller (M2), inte D-texten.', 'BIL4')
    return B2_N05 + B2_R


def b6(idx, logg):
    motiv = 'B-6: raden gäller S19 (energidelning i 27.A) men saknade giltig_fran; S19 införs i 27.A från 2027-04-01.'
    for rid in B6:
        p = idx[rid]
        kräv(not p['giltig_fran'], 'B-6: %s har redan giltig_fran' % rid)
        logg.andra(p, 'giltig_fran', '2027-04-01', 'B-6', motiv, 'S19')
        logg.andra(p, 'utgava', '27.A r1', 'B-6', motiv, 'S19')
    return list(B6)


def ap_dubbel(idx, logg):
    ut = []
    for rid, kod in AP_DUBBEL.items():
        p, b = idx[rid], jamfor_ap(idx, kod)
        kräv(b, 'B-1: jämförelsen för %s håller inte' % kod)
        motiv = ('B-1: raden föll ur A-6 (mönstret träffade "Bilaga") och gäller enligt texten också 27.A. Format, fältväg och källställe '
                 'för %s är lika i AP-PRODAT-%s och %s; 27.A-belägget läggs till och raden får utgåvan "%s".' % (kod, kod, b['id'], DUBBEL))
        logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; P 27.A r1 enligt ' + b['id'], 'B-1', motiv)
        logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | P 27.A r1 (%s): %s' % (b['id'], b['kalla_citat'][:300].rstrip()), 'B-1', motiv)
        logg.andra(p, 'utgava', DUBBEL, 'B-1', motiv)
        ut.append(rid)
    return ut


def a6_omprovning(rader, idx, logg):
    """B-1 och B-3: urvalet görs om och jämförs med vad A-6 (v56) gjorde."""
    nya, aterstallda, kvar, utfall = [], [], [], Counter()
    for p in rader:
        if p['sakerhet'] not in ('KÄLLA', 'HÄRLEDD') or (p['giltig_fran'] or '0') >= '2027-04-01':
            continue
        a6 = 'A-6' in p.get('andringar_v56', []) and 'U-1' not in p.get('andringar_v57', [])
        klass = bedom(p)
        if a6:
            utfall[('A-6', klass)] += 1
            if klass in ('bada', 'annan', None):
                if klass == 'bada':
                    kol = kallkolumn_27(p) or 'källkolumnerna'
                    motiv = ('B-3: A-6 gav raden slutdatum, men radens egen kolumn "%s" citerar P 27.A%s. Raden gäller båda utgåvorna.'
                             % (kol, ' och den tryckta statusen är lika i 26.A och 27.A' if tryckt_lika(p) else ''))
                    logg.andra(p, 'utgava', DUBBEL, 'B-3', motiv)
                    logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; P 27.A r1 (enligt kolumnen %s)' % kol, 'B-3', motiv)
                else:
                    motiv = ('B-1: A-6 gav raden slutdatum, men radens källor omfattar mer än PRODAT 26.A (%s). Slutdatumet tas bort.'
                             % (KALLA_ANNAN.search(kalltext(p)).group(0) if klass == 'annan' else 'ingen 26.A-källa'))
                    logg.andra(p, 'utgava', '', 'B-1', motiv)
                logg.andra(p, 'giltig_till', '', 'B-3' if klass == 'bada' else 'B-1', motiv)
                aterstallda.append(p['id'])
            else:
                kvar.append(p['id'])
            continue
        if p['utgava'] or p['giltig_till'] or p.get('andringar_v57') or p['id'] in AP_DUBBEL:
            continue
        utfall[('ny', klass)] += 1
        if klass == '26':
            motiv = ('B-1: raden har bara 26.A som källa men föll ur A-6, eftersom mönstret för annan källa träffade "Bilaga" (lag). '
                     '26.A gäller till och med 2027-03-31.')
            logg.andra(p, 'giltig_till', '2027-03-31', 'B-1', motiv)
            logg.andra(p, 'utgava', '26.A r4', 'B-1', motiv)
            nya.append(p['id'])
    return nya, aterstallda, kvar, utfall


def luckor_om(rader, idx, logg, berorda):
    """B-4 och B-5: täckning per variant; luckorna räknas om."""
    tidx = tackningsindex(rader)
    lrader = {p['lucka'][0]: p for p in rader if p['sakerhet'] == 'LUCKA' and p['id'].startswith('V56-LUCKA-27A-')}
    medlem = defaultdict(list)
    tagna, tillagda = [], []
    for p in rader:
        if p['sakerhet'] == 'LUCKA':
            continue
        koder = [k for k in p['lucka'] if k.startswith('L-V56-27A-')]
        avslutad = p['utgava'] == '26.A r4' and p['giltig_till'] == '2027-03-31' and p['id'] in berorda
        t = tackning(p, tidx) if avslutad else None
        if koder and (not avslutad or t):
            motiv = ('B-5: raden täcks från 2027-04-01 av %s (samma variant och fält) och tas ur luckan.' % t if t else
                     'B-3: raden gäller nu båda utgåvorna eller har annan källa och har inget slutdatum; den tas ur luckan.')
            logg.andra(p, 'lucka', [k for k in p['lucka'] if not k.startswith('L-V56-27A-')], 'B-5' if t else 'B-3', motiv)
            tagna.append(p['id'])
        elif avslutad and not t and not koder:
            tillagda.append(p)
        elif koder:
            medlem[koder[0]].append(p)
    # Nya otäckta rader: till luckan för fliken om en finns, annars till den gemensamma luckan.
    per_flik = {r['kolumner']['Kluster']: k for k, r in lrader.items()}
    gemensam = next(k for k, r in lrader.items() if r['kolumner']['Kluster'].startswith('övriga flikar'))
    for p in tillagda:
        kod = per_flik.get(p['flik'], gemensam)
        fynd = 'B-4' if 'A-6' in p.get('andringar_v56', []) else 'B-1'
        logg.andra(p, 'lucka', list(p['lucka']) + [kod], fynd,
                   '%s: raden slutar 2027-03-31 och ingen 27.A-rad gäller samma variant och fält; täckningen står i luckan %s.'
                   % (fynd, lrader[kod]['id']))
        medlem[kod].append(p)
    for kod, r in lrader.items():
        ps = medlem.get(kod, [])
        flikar = Counter(p['flik'] for p in ps)
        kluster = r['kolumner']['Kluster'] if not r['kolumner']['Kluster'].startswith('övriga flikar') else \
            'övriga flikar (%s)' % '; '.join('%s: %d' % fn for fn in sorted(flikar.items()))
        motiv = ('B-4/B-5: luckan räknas om efter att täckningen prövats per variant och A-6-urvalet gjorts om (%d rader).' % len(ps))
        logg.andra(r, 'kolumner.Antal 26.A-rader', str(len(ps)), 'B-4', motiv)
        if not ps:
            motiv = ('B-3/B-5: luckan har inga rader kvar; alla dess rader gäller nu båda utgåvorna, har annan källa eller täcks av en '
                     '27.A-rad för samma variant och fält. Luckan stängs och raden blir INFO.')
            logg.andra(r, 'sakerhet', 'INFO', 'B-3', motiv)
            stangd = 'Luckan stängdes i omgång 23: inga rader i fliken "%s" saknar längre täckning från 2027-04-01.' % kluster
            for f in ('regel', 'forvantat_beteende', 'testfall'):
                logg.andra(r, f, stangd, 'B-3', motiv)
            continue
        logg.andra(r, 'kolumner.Kluster', kluster, 'B-4', motiv)
        exempel = ', '.join(p['id'] for p in ps[:3]) or '–'
        logg.andra(r, 'regel', 'Från 2027-04-01 saknas 27.A-rader för samma variant och fält för %d rader i fliken "%s" som bara har 26.A '
                   'som källa och därför slutar 2027-03-31 (till exempel %s). Luckan är öppen och prövas i steg 7 mot P 27.A r1. '
                   'Inget tillfälligt val anges, eftersom källan i repot inte stöder något.' % (len(ps), kluster, exempel), 'B-4', motiv)
        logg.andra(r, 'forvantat_beteende', 'Luckan för fliken "%s" är öppen från 2027-04-01 tills raderna är prövade mot P 27.A r1 '
                   '(steg 7).' % kluster, 'B-4', motiv)
        logg.andra(r, 'testfall', 'Prövas i steg 7 mot P 27.A r1 för fliken "%s".' % kluster, 'B-4', motiv)
    return tagna, [p['id'] for p in tillagda], {k: len(medlem.get(k, [])) for k in lrader}, tidx


def kontroller(rader, utanfor, logg, v57_antal, berorda, tidx):
    K_ = OrderedDict()
    ids = [p['id'] for p in rader] + [p['id'] for p in utanfor]
    K_['unika_id'] = ('samma id mer än en gång', [i for i, n in Counter(ids).items() if n > 1])
    K_['radantal'] = ('v58 har samma antal rader som v57', [] if len(rader) == v57_antal else [str(len(rader))])
    K_['inga_omojliga_intervall'] = ('giltig_fran > giltig_till', [p['id'] for p in rader if p['giltig_fran'] and p['giltig_till']
                                                                   and p['giltig_fran'] > p['giltig_till']])
    K_['inga_26A_utan_slutdatum'] = ('utgava "26.A r4" utan slutdatum 2027-03-31 eller tidigare',
                                     [p['id'] for p in rader if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    K_['b1_bara_26A_utan_slutdatum'] = (
        'KÄLLA/HÄRLEDD som gäller före 2027-04-01 utan utgåva och slutdatum, med bara 26.A som källa (alla källkolumner, rättat mönster)',
        [p['id'] for p in rader if p['sakerhet'] in ('KÄLLA', 'HÄRLEDD') and not p['utgava'] and not p['giltig_till']
         and (p['giltig_fran'] or '0') < '2027-04-01' and bedom(p) == '26'])
    K_['b3_avslutad_trots_27A'] = (
        'rad som A-6 gav slutdatum fast källkolumnerna citerar 27.A med lika status och texten inte är bunden till en utgåva',
        [p['id'] for p in rader if 'A-6' in p.get('andringar_v56', []) and p['giltig_till'] == '2027-03-31' and bedom(p) == 'bada'])
    traff = []
    for p in rader:
        if p['id'] not in berorda or p['utgava'] != '26.A r4' or p['giltig_till'] != '2027-03-31':
            continue
        i_lucka = any(k.startswith('L-V56-27A-') for k in p['lucka'])
        if bool(tackning(p, tidx)) == i_lucka:
            traff.append(p['id'])
    K_['b4_b5_tackning_eller_lucka'] = ('avslutad rad som både har 27.A-rad för samma variant och fält och står i lucka, eller ingetdera', traff)
    lrader = [p for p in rader if p['id'].startswith('V56-LUCKA-27A-')]
    medlemmar = Counter(k for p in rader for k in p['lucka'] if k.startswith('L-V56-27A-') and not p['id'].startswith('V56-LUCKA-27A-'))
    K_['luckantal_stammer'] = ('luckradens antal stämmer inte med antalet rader som hänvisar till den',
                               [p['id'] for p in lrader if int(p['kolumner']['Antal 26.A-rader']) != medlemmar[p['lucka'][0]]])
    idx = {p['id']: p for p in rader}
    K_['b2_316_n05'] = ('Z09B/D/F/G-F-316 tillåter 41/42, eller Z06E/Z09E-F-316 har D-texten',
                        [i for i in B2_N05 if NY_316_D in radtext(idx[i])] + [i for i in B2_R if NY_316_D in radtext(idx[i])])
    K_['b6_s19_utan_start'] = ('B-6-rad utan giltig_fran', [i for i in B6 if not idx[i]['giltig_fran']])
    med_post = {x['rad_id'] for x in logg.poster}
    K_['varje_andring_har_post'] = ('rad med andringar_v58 utan ändringspost', [p['id'] for p in rader if p['andringar_v58'] and p['id'] not in med_post])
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
    rader = las_jsonl_gz(indata['v57'][1])
    utanfor = las_jsonl_gz(indata['v57_utanfor'][1])
    v56idx = {p['id']: p for p in las_jsonl_gz(os.path.join(args.kalla, 'regelmatris-v56/regler_v56.jsonl.gz'))}
    fore = Counter(p['sakerhet'] for p in rader)
    for p in rader:
        p['andringar_v58'] = []
    idx = {p['id']: p for p in rader}
    logg = Logg()
    res = OrderedDict()
    res['B-2'] = b2(idx, logg, v56idx)
    res['B-6'] = b6(idx, logg)
    ap_rader = ap_dubbel(idx, logg)
    nya, aterstallda, kvar, utfall = a6_omprovning(rader, idx, logg)
    berorda = {p['id'] for p in rader if ('A-6' in p.get('andringar_v56', []) or 'A-7' in p.get('andringar_v56', [])
                                         or 'B-1' in p['andringar_v58'])}
    tagna, tillagda, lantal, tidx = luckor_om(rader, idx, logg, berorda)

    kontr = kontroller(rader, utanfor, logg, len(idx), berorda, tidx)
    for namn, (_, t) in kontr.items():
        print('kontroll', namn, 'OK' if not t else 'FEL %d: %s' % (len(t), ', '.join(t[:6])))
    if any(t for _, t in kontr.values()):
        print('minst en kontroll FEL; ingenting skrivs')
        return 1

    ut_katalog = os.path.abspath(args.ut)
    tmp = tempfile.mkdtemp(prefix='.bygg_v58_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_jsonl_gz(os.path.join(tmp, 'regler_v58.jsonl.gz'), rader)
        skriv_jsonl_gz(os.path.join(tmp, 'regler_v58_utanfor.jsonl.gz'), utanfor)
        rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
        rt = ['\t'.join(rubrik)] + ['\t'.join([str(n)] + [tsv(x[k]) for k in rubrik[1:]]) for n, x in enumerate(logg.poster, 1)]
        skriv_text(os.path.join(tmp, 'ANDRINGAR_v58.tsv'), '\n'.join(rt) + '\n')
        efter = Counter(p['sakerhet'] for p in rader)
        meta = OrderedDict([('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v57, omgång 22'), ('antal', len(rader)),
                            ('fil', 'regler_v58.jsonl.gz'), ('nya_falt', {'andringar_v58': 'Fynd-id (B-1–B-6) i omgång 23.'}),
                            ('sakerhet', OrderedDict(sorted(efter.items()))), ('utanfor', {'antal': len(utanfor), 'andrat': 'nej'}),
                            ('andringsposter', len(logg.poster))])
        skriv_text(os.path.join(tmp, 'regler_v58_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')
        per_rad, per_post = {x: set() for x in FYND}, Counter()
        for x in logg.poster:
            per_rad[x['fynd_id']].add(x['rad_id'])
            per_post[x['fynd_id']] += 1
        k = ['# Kontroll av regelmatris v58 (omgång 23)\n',
             'Rapporten skrivs av `bygg_v58.py`. Bygget skriver ingenting om någon kontroll är FEL.\n',
             '## Indata\n', '| Fil | sha256 |\n|---|---|'] + ['| `%s` | `%s` |' % (rel, sha) for rel, _, sha in indata.values()]
        k += ['\n## Automatiska kontroller\n', '| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|']
        k += ['| `%s` | %s | %d | %s |' % (n, b, len(t), 'OK' if not t else 'FEL') for n, (b, t) in kontr.items()]
        k += ['\nSamlat utfall: **alla kontroller OK**.\n', '## Räknetal\n', '| Säkerhet | v57 | v58 |\n|---|---|---|']
        k += ['| %s | %d | %d |' % (s, fore[s], efter[s]) for s in sorted(set(fore) | set(efter))]
        k += ['\n## Ändrade rader per fynd\n', '| Fynd | Rader | Poster |\n|---|---|---|']
        k += ['| %s | %d | %d |' % (x, len(per_rad[x]), per_post[x]) for x in FYND]
        k += ['| **Unika rader** | **%d** | **%d** |\n' % (len({x['rad_id'] for x in logg.poster}), len(logg.poster))]
        k += ['## A-6-urvalet omprövat (B-1, B-3)\n',
              '| Grupp | Klass | Rader | Åtgärd |\n|---|---|---|---|']
        atg = {'26': 'slutdatum 2027-03-31', 'bada': 'utgåvan 26.A r4 + 27.A r1, inget slutdatum', 'annan': 'inget slutdatum (annan källa)',
               None: 'inget slutdatum (ingen 26.A-källa)', '26-skiljer': 'behåller slutdatum (tryckt status skiljer)',
               '26-textbunden': 'behåller slutdatum (texten är bunden till en utgåva)'}
        for (g, kl), n in sorted(utfall.items(), key=lambda x: (x[0][0], str(x[0][1]))):
            a = atg[kl] if g == 'A-6' else ('slutdatum 2027-03-31' if kl == '26' else 'ingen ändring')
            if g == 'A-6' and kl in ('26', '26-skiljer', '26-textbunden'):
                a = 'behåller slutdatum'
            k.append('| %s | %s | %d | %s |' % ('A-6 i v56' if g == 'A-6' else 'inte ändrade i v56', kl, n, a))
        k += ['\nNya slutdatum (B-1): %d. Slutdatum borttaget (B-1, B-3): %d. `AP-PRODAT-A204` och `BYGG-AP-P-02` har fått utgåvan '
              '"26.A r4 + 27.A r1" efter jämförelse med `P27-AP-A204`.\n' % (len(nya), len(aterstallda))]
        k += ['## Luckor (B-4, B-5)\n', 'Täckningen räknas bara när en 27.A-rad gäller samma variant och fält (samma huvudtyp när '
              'raden saknar variant). %d rader togs ur luckorna och %d lades till.\n' % (len(tagna), len(tillagda)),
              '| Lucka | Rader |\n|---|---|'] + ['| `%s` | %d |' % (kod, n) for kod, n in sorted(lantal.items())]
        k += ['\n## B-6\n', 'Fick giltig_fran 2027-04-01: ' + ', '.join('`%s`' % i for i in B6) + '.\n',
              'Inte ändrade: ' + '; '.join('`%s` (%s)' % kv for kv in B6_UNDANTAG.items()) + '.\n']
        skriv_text(os.path.join(tmp, 'KONTROLL_v58.md'), '\n'.join(k) + '\n')
        shutil.copyfile(os.path.join(HAR, 'README.md'), os.path.join(tmp, 'README.md'))
        shutil.copyfile(os.path.abspath(__file__), os.path.join(tmp, 'bygg_v58.py'))
        filer = OrderedDict()
        for namn, antal in [('regler_v58.jsonl.gz', len(rader)), ('regler_v58_utanfor.jsonl.gz', len(utanfor)),
                            ('regler_v58_meta.json', None), ('ANDRINGAR_v58.tsv', len(logg.poster)), ('KONTROLL_v58.md', None),
                            ('README.md', None), ('bygg_v58.py', None)]:
            sok = os.path.join(tmp, namn)
            e = OrderedDict([('sha256', sha256_fil(sok)), ('byte', os.path.getsize(sok))])
            if antal is not None:
                e['rader'] = antal
            filer[namn] = e
        export = OrderedDict([
            ('versions_id', 'regelmatris-v58-omg23-' + filer['regler_v58.jsonl.gz']['sha256'][:12]),
            ('version', VERSION), ('skapad', DATUM), ('last', bool(args.last)),
            ('status', 'låst' if args.last else 'väntar på granskning'),
            ('kalla', OrderedDict([('bas', 'regelmatris v57, omgång 22'), ('fynd', ['granskare B av v57: B-1–B-6']),
                                   ('indata', OrderedDict((n, OrderedDict([('fil', r), ('sha256', s)])) for n, (r, _, s) in indata.items())),
                                   ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v58/bygg_v58.py [--last]')])),
            ('filer', filer), ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontr.items())), ('kontroller_ok', True),
            ('facit', OrderedDict([('fil', 'regler_v58.jsonl.gz'), ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
                                   ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
                                   ('regel', 'Som i v55: generatorn läser bara filerna ovan, kontrollerar sha256 och kräver last: true.')])),
        ])
        skriv_text(os.path.join(tmp, 'EXPORT_v58.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print('versions_id:', export['versions_id'])
    print('nya slutdatum:', len(nya), '| borttagna slutdatum:', len(aterstallda), '| ur lucka:', len(tagna), '| till lucka:', len(tillagda))
    print('rader v58:', len(rader), '| ändringsposter:', len(logg.poster))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e)
        sys.exit(1)
