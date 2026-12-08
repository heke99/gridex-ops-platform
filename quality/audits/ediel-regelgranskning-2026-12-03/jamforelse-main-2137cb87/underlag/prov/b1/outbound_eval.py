import json
def load_out(path):
    R={}
    for r in json.load(open(path)): R[(r['variant'],r['field'],r['op'])]=r
    return R
def evaluate_out(R,variant,field,st,coded):
    res=[]
    if (variant,'*','base') not in R: return [('ob','EJ','ingen baslinje')]
    d=R.get((variant,field,'del')); a=R.get((variant,field,'add')); b=R.get((variant,field,'bad'))
    ok=lambda r: r and not r.get('skip') and 'err' not in r
    if st=='R':
        if ok(d): res.append(('ob','OK' if d['issues'] else 'AVV',f"utelämnat fält: {d['issues'][:2] or 'inget spärrande fel'}"))
        else: res.append(('ob','EJ','fältet saknas i baslinjen' if not d or d.get('skip') else d.get('err')))
    elif st=='-':
        if ok(a): res.append(('ob','OK' if a['issues'] else 'AVV',f"medskickat fält: {a['issues'][:2] or 'inget spärrande fel'}"))
        elif ok(d): res.append(('ob','AVV','fältet finns i baslinjen trots -'))
        else: res.append(('ob','EJ','ingen prob'))
    elif st=='O':
        if ok(d): res.append(('ob','OK' if not d['issues'] else 'AVV',f"utelämnat O-fält: {d['issues'][:2] or 'inget spärrande fel'}"))
        elif ok(a): res.append(('ob','OK' if not a['issues'] else 'AVV',f"tillagt O-fält: {a['issues'][:2] or 'inget spärrande fel'}"))
        else: res.append(('ob','EJ','ingen prob'))
    if coded and st in ('R','O','D') and ok(b):
        res.append(('obv','OK' if b['issues'] else 'AVV',f"ogiltigt värde: {b['issues'][:2] or 'inget spärrande fel'}"))
    return res
