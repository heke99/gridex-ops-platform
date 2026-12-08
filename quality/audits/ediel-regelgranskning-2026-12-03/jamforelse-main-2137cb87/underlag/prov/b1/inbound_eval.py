import json,collections
GRP={'END_USER_GROUP':['227','228','231','232','316','229','END_USER_GROUP'],'INSTALLATION_GROUP':['233','234','235','236','237','INSTALLATION_GROUP'],'INVOICEE_GROUP':['250','251','252','253','317','318','INVOICEE_GROUP']}
def load_probe(path):
    d=json.load(open(path)); R={}
    for r in d: R[(r['variant'],r['field'],r['op'])]=r
    return R
def neg(r): return r.get('syn')!='accepted' or r.get('contrl')=='negative' or bool(r.get('errs'))
def has(r,erc,f):
    fs=GRP.get(f,[f])
    return any(e.split('/')[0]==erc and e.split('/')[1] in fs for e in r.get('errs',[]))
def evaluate(R,variant,field,st,coded):
    """returnerar lista med (dimension, utfall, text)"""
    res=[]
    base=R.get((variant,'*','base'))
    if not base: return [('rt','EJ','ingen baslinje')]
    d=R.get((variant,field,'del')); a=R.get((variant,field,'add')); b=R.get((variant,field,'bad'))
    if st=='R':
        if d and not d.get('skip'):
            res.append(('rt','OK' if has(d,'41',field) else 'AVV', f"utelämnat fält gav {d.get('errs') or d.get('app')}"))
        else: res.append(('rt','EJ','fältet saknas i baslinjen'))
    elif st=='-':
        if a and not a.get('skip'):
            if a['syn']!='accepted': res.append(('rt','EJ',f"inlagt fält gav syntaxutfall {a['syn']} (placering i prob)"))
            else: res.append(('rt','OK' if not neg(a) else 'AVV', f"medskickat fält gav {a.get('errs') or a.get('app')}"))
        elif d and not d.get('skip'):
            res.append(('rt','OK' if not any(e.endswith('/'+field) for e in d.get('errs',[])) else 'AVV','fält i baslinje'))
        else: res.append(('rt','EJ','ingen prob'))
    elif st=='O':
        if d and not d.get('skip'):
            res.append(('rt','OK' if not has(d,'41',field) else 'AVV', f"utelämnat O-fält gav {d.get('errs') or d.get('app')}"))
        elif a and not a.get('skip') and a['syn']=='accepted':
            res.append(('rt','OK' if not neg(a) else 'AVV', f"tillagt O-fält gav {a.get('errs') or a.get('app')}"))
        else: res.append(('rt','EJ','ingen prob'))
    if coded and st in ('R','O','D'):
        if b and not b.get('skip'):
            if b['syn']!='accepted': res.append(('rtv','OK',f"ogiltigt värde gav negativt CONTRL ({b['syn']})"))
            else: res.append(('rtv','OK' if has(b,'42',field) else 'AVV', f"ogiltigt värde gav {b.get('errs') or b.get('app')}"))
    return res
