W={
'Z09B':"BGM+Z09+REF+9+AB'DTM+137:202612062038:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735123456789012345:::9'DTM+157:202702021300:203'CCI++Z13'CAV+Z27'RFF+LI:Z09ACD'RFF+Z05:TES'NAD+Z02+22222:160:SVK",
'Z09D:start':"BGM+Z09+REF+9+AB'DTM+137:202612062038:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735123456789012345:::9'DTM+92:202702021300:203'CCI++Z13'CAV+Z70'RFF+LI:LI29'RFF+Z05:TES'NAD+Z02+11111:160:SVK",
'Z09D:slut':"BGM+Z09+REF+9+AB'DTM+137:202612062038:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735123456789012345:::9'DTM+93:202702021300:203'CCI++Z13'CAV+Z70'RFF+LI:LIE7'RFF+Z05:TES'NAD+Z02+11111:160:SVK",
'Z09F':"BGM+Z09+DOC+9+AB'DTM+137:202609301300:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999123456789012:::9'DTM+157:202610011300:203'CCI++Z13'CAV+E64'CCI++Z04'CAV+Z04'RFF+LI:LI'RFF+Z05:TES'NAD+Z02+99999:160:SVK",
'Z09G':"BGM+Z09+DOC+9+AB'DTM+137:202609301300:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999123456789012:::9'DTM+157:202610011300:203'CCI++Z13'CAV+E32'CCI++Z04'CAV+Z03'RFF+LI:LI'RFF+Z05:TES'NAD+Z02+99999:160:SVK",
'Z09E':"BGM+Z09+DOC+9+AB'DTM+137:202609301300:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999123456789012:::9'DTM+157:202610011300:203'CCI++Z13'CAV+E34'CCI++Z17'CAV+Z41'RFF+LI:LI'RFF+Z05:TES'NAD+UD+199001019999:SE1:260++SYNTHETIC CUSTOMER+TEST ROAD 1+TEST++12345+SE'NAD+Z02+99999:160:SVK",
'Z08H':"BGM+Z08+DOC1+9+AB'DTM+137:202609301300:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999123456789012:::9'DTM+93:202610011300:203'CCI++Z13'CAV+Z25'RFF+LI:LI1'RFF+Z05:TES'NAD+UD+199001019999:SE1:260++SYNTHETIC CUSTOMER+TEST ROAD 1+TEST++12345+SE'NAD+Z02+99999:160:SVK",
'Z08LK':"BGM+Z08+DOC1+9+AB'DTM+137:202609301300:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999123456789012:::9'DTM+93:202610011300:203'CCI++Z13'CAV+Z23'RFF+LI:LI1'RFF+Z05:TES'NAD+UD+199001019999:SE1:260++SYNTHETIC CUSTOMER+TEST ROAD 1+TEST++12345+SE'NAD+Z02+99999:160:SVK",
'Z03H':"BGM+Z03+DOC1+9+AB'DTM+137:202609301300:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999123456789012:::9'DTM+92:202611010000:203'CCI++Z13'CAV+Z25'RFF+LI:LI1'RFF+Z05:TES'NAD+UD+199001019999:SE1:260++SYNTHETIC CUSTOMER+TEST ROAD 1+TEST++12345+SE'NAD+Z02+99999:160:SVK",
}
def segs(w): return w.split("'")
def cci(w,q):
    s=segs(w)
    for i,x in enumerate(s):
        if x=='CCI++'+q: return s[i+1] if i+1<len(s) else ''
    return None
def present(w,f):
    s=segs(w); has=lambda p: any(x.startswith(p) for x in s)
    nadud=[x for x in s if x.startswith('NAD+UD+')]
    nadit=[x for x in s if x.startswith('NAD+IT+')]
    nadiv=[x for x in s if x.startswith('NAD+IV+')]
    def el(seg,i):
        p=seg.split('+'); return p[i] if len(p)>i and p[i] else ''
    m={'311':True,'312':True,'202':has('BGM+'),'203':has('BGM+'),'204':len(segs(w)[0].split('+'))>3,'313':len(segs(w)[0].split('+'))>4,
       '205':has('DTM+137'),'206':has('DTM+ZZZ'),'301':False,'207':has('NAD+FR'),'315':has('RFF+XA'),'208':has('NAD+DO'),
       '314':has('LIN+'),'209':any(x.startswith('LIN+') and el(x,3) for x in s),'258':any(x.startswith('LIN+') and el(x,4) for x in s),
       '210':has('DTM+92'),'211':has('DTM+93'),'302':has('DTM+90'),'321':has('DTM+91'),'216':has('DTM+157'),'212':has('DTM+51'),'249':has('DTM+329'),
       '508':has('DTM+354'),'326':has('DTM+693'),'327':has('DTM+164'),'303':False,'213':has('QTY+31'),
       '214':cci(w,'Z02') is not None,'215':cci(w,'Z03') is not None,'217':cci(w,'Z04') is not None,'218':cci(w,'Z05') is not None,'219':cci(w,'Z06') is not None,
       '306':cci(w,'Z07') is not None,'307':cci(w,'Z08') is not None,'220':cci(w,'Z09') is not None,'222':cci(w,'Z12') is not None,'223':cci(w,'Z13') is not None,
       '259':cci(w,'Z16') is not None,'254':cci(w,'Z15') is not None,'242':(cci(w,'Z14') or '').startswith(':::'),'506':(cci(w,'Z14') or '').startswith('::::'),
       '310':cci(w,'Z17') is not None,'513':cci(w,'Z22') is not None,'322':cci(w,'Z23') is not None,'323':cci(w,'Z24') is not None,'324':cci(w,'Z25') is not None,
       '224':has('RFF+MG'),'225':has('RFF+Z02'),'308':has('RFF+VC'),'260':has('RFF+Z05'),'320':has('RFF+Z08'),'240':has('RFF+Z06'),'319':has('RFF+Z07'),'261':has('RFF+ANJ'),
       '226':has('RFF+LI'),'325':has('RFF+Z09'),
       'Elanvändare':bool(nadud),'227':bool(nadud),'228':bool(nadud),'229':any(el(x,5) for x in nadud),'231':any(el(x,8) for x in nadud),'232':any(el(x,6) for x in nadud),'316':any(el(x,9) for x in nadud),
       'Anläggning':bool(nadit),'233':bool(nadit),'234':bool(nadit),'235':bool(nadit),'236':bool(nadit),'237':bool(nadit),
       'Fakturamottagare':bool(nadiv),'250':bool(nadiv),'251':bool(nadiv),'252':bool(nadiv),'253':bool(nadiv),'317':bool(nadiv),'318':bool(nadiv),
       '262':has('NAD+Z02')}
    return m.get(f)
