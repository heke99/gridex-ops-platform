"""Provar rättelserna (granskare C:s fynd och ägarbesluten 2026-12-10) i v56_granskare_c.py mot den låsta regelmatrisen v55, utan att ändra den.

    python3 -I prova_v56_granskare_c.py               # prövar och skriver ANDRINGAR_v56_granskare_c.tsv
    python3 -I prova_v56_granskare_c.py --kontrollera # prövar och jämför med den incheckade filen; skriver ingenting

Prövningen kräver att
- indata är den låsta v55 (sha256 nedan),
- varje kontroll i v56_granskare_c.kontroller() har träffar före och är tom efter rättelserna,
- bara de rader som rättelserna avser ändras eller tillkommer, och varje ändrat fält har exakt en post i ändringsloggen,
- v55:s egna kontroller för E2SE6A och mottagning inte får nya träffar.
"""
import sys

sys.dont_write_bytecode = True

import copy  # noqa: E402
import csv  # noqa: E402
import gzip  # noqa: E402
import hashlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402

HAR = os.path.dirname(os.path.abspath(__file__))
V55 = os.path.join(os.path.dirname(HAR), 'regelmatris-v55')
sys.path.insert(0, V55)
sys.path.insert(0, HAR)

import v55_gemensamt as g  # noqa: E402
import v56_granskare_c as c  # noqa: E402

LAST_V55 = ('regler_v55.jsonl.gz', '271b3b3921d6889d8c4d1fb6181d7a8a80f939143618d094c596c65768d17971')
UTFIL = os.path.join(HAR, 'ANDRINGAR_v56_granskare_c.tsv')
BERORDA = (set(c.MOTTAG_RADER) | {c.SANDRAD, c.BYGG_MOTTAG, c.FT08, c.VE02} | set(c.REV4_RADER) | set(c.C5_FACIT) | set(c.C2_RADER)
           | set(c.B4_RADER))
NYA_RADER = set()


def las_v55():
    sokvag = os.path.join(V55, LAST_V55[0])
    with open(sokvag, 'rb') as f:
        data = f.read()
    sha = hashlib.sha256(data).hexdigest()
    g.kräv(sha == LAST_V55[1], 'indata är inte den låsta v55: sha256 %s' % sha)
    return [json.loads(rad) for rad in gzip.decompress(data).decode('utf-8').splitlines() if rad.strip()]


def falt_skillnader(fore, efter):
    ut = []
    for nyckel in sorted(set(fore) | set(efter)):
        if nyckel == 'kolumner':
            a, b = fore.get(nyckel) or {}, efter.get(nyckel) or {}
            ut += ['kolumner.' + k for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]
        elif nyckel != 'andringar_v55' and fore.get(nyckel) != efter.get(nyckel):
            ut.append(nyckel)
    return ut


def tsv(poster):
    buf = io.StringIO()
    w = csv.writer(buf, delimiter='\t', lineterminator='\n')
    w.writerow(['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat'])
    for nr, p in enumerate(poster, 1):
        w.writerow([nr] + [p[k] if p[k] is not None else '' for k in ('rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat')])
    return buf.getvalue()


def main(argv):
    kontrollera = '--kontrollera' in argv
    fore = las_v55()
    efter = copy.deepcopy(fore)
    c.registrera_kallor(g.K)

    k_fore = c.kontroller(fore)
    logg = g.Logg()
    c.kor(efter, logg, g.kräv)
    c.kor_agarbeslut(efter, logg, g.kräv)
    k_efter = c.kontroller(efter)

    fel = []
    for namn in k_fore:
        print('kontroll %-34s före: %2d  efter: %d  %s' % (namn, len(k_fore[namn]), len(k_efter[namn]), ', '.join(k_fore[namn])))
        if not k_fore[namn]:
            fel.append('%s hittar inget i v55, så den prövar inte rättelsen' % namn)
        if k_efter[namn]:
            fel.append('%s har träffar efter rättelserna: %s' % (namn, ', '.join(k_efter[namn])))

    loggade = [(p['rad_id'], p['falt']) for p in logg.poster if p['falt'] != '(ny rad)']
    if len(loggade) != len(set(loggade)):
        fel.append('mer än en post för samma fält')
    loggade = set(loggade)
    nya_poster = {p['rad_id'] for p in logg.poster if p['falt'] == '(ny rad)'}
    per_id_fore = {p['id']: p for p in fore}
    ids_efter = [p['id'] for p in efter]
    g.kräv(len(ids_efter) == len(set(ids_efter)), 'dubbla id efter rättelserna')
    if set(ids_efter) - set(per_id_fore) != NYA_RADER or nya_poster != NYA_RADER or set(per_id_fore) - set(ids_efter):
        fel.append('nya eller borttagna rader stämmer inte: %s' % sorted(set(ids_efter) ^ set(per_id_fore)))
    g.kräv([i for i in ids_efter if i not in NYA_RADER] == [p['id'] for p in fore], 'radordningen ändrades')
    andrade = set()
    for b in efter:
        if b['id'] in per_id_fore:
            for f in falt_skillnader(per_id_fore[b['id']], b):
                andrade.add((b['id'], f))
    if {i for i, _ in andrade} - BERORDA:
        fel.append('rader utanför rättelserna ändrades: %s' % sorted({i for i, _ in andrade} - BERORDA))
    if andrade != loggade:
        fel.append('ändrade fält utan post eller post utan ändring: %s' % sorted(andrade ^ loggade))

    # v55:s kontroll n07_en_period_per_rad för perioden till och med 2027-06-30: texten får inte beskriva perioden från
    # 2027-07-01. Mönstret "ERC 42 med A904 260" är undantaget här, eftersom Ä12 gör den prövningen giltig hela perioden.
    import re as _re
    def juli_text(rader):
        return [p['id'] for p in rader if p['id'] in c.C2_RADER and p['giltig_till'] == '2027-06-30'
                and _re.search(r'från 2027-07-01|bör avvisas|prövas mot fält 260', ' '.join(
                    [p['regel'], p['forvantat_beteende'], p['testfall']] + [str(v) for v in p['kolumner'].values()]))]
    juli, juli_fore = juli_text(efter), juli_text(fore)
    print('kontroll %-34s före: %2d  efter: %d' % ('c2_period_a_utan_juli', len(juli_fore), len(juli)))
    if set(juli) - set(juli_fore):
        fel.append('C-2-rader beskriver perioden från 2027-07-01 efter rättelsen: %s' % sorted(set(juli) - set(juli_fore)))

    # v55:s egna kontroller för samma fel får inga nya träffar.
    def v55_e2se6a(rader):
        import re
        return sorted(p['id'] for p in rader if p['sakerhet'] not in ('INFO', 'PROV')
                      and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')
                      and re.search(r'Aktuell svensk elprofil E2SE6A|E2SE6A i aktuell svensk elprofil|'
                                    r'[Ss]vensk elprofil E2SE6A(?! till| enligt 26\.A)', g.radtext(p)))
    if set(v55_e2se6a(efter)) - set(v55_e2se6a(fore)):
        fel.append('aktuell_profil_e2se6a_efter_overgang får nya träffar')

    print('ändrade rader: %d, nya rader: %d, ändrade fält: %d, poster: %d' % (len({i for i, _ in andrade}), len(nya_poster), len(andrade),
                                                                         len(logg.poster)))
    if fel:
        for f in fel:
            print('FEL:', f, file=sys.stderr)
        return 1

    text = tsv(logg.poster)
    if kontrollera:
        with open(UTFIL, encoding='utf-8') as f:
            if f.read() != text:
                print('FEL: %s skiljer sig från prövningen' % os.path.basename(UTFIL), file=sys.stderr)
                return 1
        print('prövningen är identisk med %s' % os.path.basename(UTFIL))
        return 0
    with open(UTFIL, 'w', encoding='utf-8') as f:
        f.write(text)
    print('skrev', os.path.basename(UTFIL))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
