# Kodens effektiva R/D/O/- per huvudtyp+undertyp+fält, härlett ur TS-filer lästa som text.
import re
import parse_code as pc
def lineof(path, needle, nth=1):
    src=open(f'{pc.WT}/{path}',encoding='utf-8').read().splitlines()
    n=0
    for i,l in enumerate(src,1):
        if needle in l:
            n+=1
            if n==nth: return f'{path}:{i}'
    return f'{path}:?'
class Model:
    def __init__(self):
        self.M=pc.matrix(); self.S=pc.subtype_reqs(); self.T=pc.subtypes()
        self.dt_src=open(f'{pc.WT}/lib/ediel/prodat/prodatDateFields.ts',encoding='utf-8').read()
        gas=open(f'{pc.WT}/lib/ediel/prodat/prodatGasApplicability.ts',encoding='utf-8').read()
        m=re.search(r"isGasApplicabilityField=\(code:string,field:string\):boolean=>field==='320'\?\[([^\]]*)\]\.includes\(code\):field==='240'&&\[([^\]]*)\]",gas)
        self.gas={'320':re.findall(r"'(\w+)'",m.group(1)),'240':re.findall(r"'(\w+)'",m.group(2))}
        d=open(f'{pc.WT}/lib/ediel/prodat/prodatDeathStatus.ts',encoding='utf-8').read()
        m=re.search(r"const allowed:Record<string,string\[\]>=\{([^}]*)\}",d)
        self.death_allowed={k:re.findall(r"'(\w+)'",v) for k,v in re.findall(r"(Z\d\d):\[([^\]]*)\]",m.group(1))}
        m=re.search(r"if\(subtype!==\(code==='Z05'\?'(\w+)':'(\w+)'\)\)return false",d)
        self.death_true={'Z05':m.group(1),'Z06':m.group(2),'Z09':m.group(2)}
        pa=open(f'{pc.WT}/lib/ediel/prodat/prodatParentApplicability.ts',encoding='utf-8').read()
        m=re.search(r"Z14N_INAPPLICABLE_PARENT_FIELDS = new Set\(\[(.*?)\]\)",pa,re.S)
        self.z14n_parent=re.findall(r"'(\w+)'",m.group(1))
        m=re.search(r"PRODAT_END_USER_CHILD_FIELDS: readonly string\[\] = Object.freeze\(\[([^\]]*)\]\)",pa)
        self.eu_children=re.findall(r"'(\w+)'",m.group(1))
    def date_excluded(self,code,sub,field):
        # prodatDateFields.ts:20-25
        m=re.search(r"if \(code === 'Z14' && subtype === 'N'\) return \[([^\]]*)\]\.includes\(field\)",self.dt_src)
        z14n=re.findall(r"'(\d+)'",m.group(1))
        if code=='Z14' and sub=='N': return field in z14n
        if code=='Z09': return field=='216' if sub=='D' else field in ('210','211')
        return False
    def eff(self,code,sub,field):
        r=self.M.get(field)
        if not r: return None,[]
        st=r['req'][code]; refs=[f"lib/ediel/prodat/prodat26AFieldMatrix.ts:{r['line']}"]
        if field in self.gas and code in self.gas[field]:
            return '-',refs+[lineof('lib/ediel/prodat/prodatGasApplicability.ts',"isGasApplicabilityField=")+' (el: forbidden)']
        if self.date_excluded(code,sub,field):
            return '-',refs+[lineof('lib/ediel/prodat/prodatDateFields.ts','export function prodatDateExcludedBySubtype')]
        for s in self.S:
            if s['code']==code and s['field']==field and sub in s['outcomes']:
                o=s['outcomes'][sub]
                return {'required':'R','optional':'O','forbidden':'-'}[o],refs+[f"lib/ediel/prodat/prodatSubtypeRequirement.ts:{s['line']}"]
        if code in ('Z06','Z09') and (field in ('END_USER_GROUP','229') or field in self.eu_children):
            for s in self.S:
                if s['code']==code and s['field']=='227' and sub in s['outcomes']:
                    o=s['outcomes'][sub]
                    if o=='forbidden': return '-',refs+[lineof('lib/ediel/prodat/prodatParentApplicability.ts','export function isProdatFieldInInapplicableParent')]
                    if field=='END_USER_GROUP' and o=='required': return 'R',refs+[lineof('lib/ediel/prodat/prodatParentApplicability.ts','export function resolveProdatEndUserGroupRequirement')]
        if code=='Z14' and sub=='N' and field in self.z14n_parent:
            return '-',refs+[lineof('lib/ediel/prodat/prodatParentApplicability.ts','Z14N_INAPPLICABLE_PARENT_FIELDS = new Set')]
        if code=='Z14' and sub in ('V','VH') and field in ('END_USER_GROUP','INSTALLATION_GROUP'):
            return 'R',refs+[lineof('lib/ediel/rulebook/prodatZ14Policy.ts',"if (parent && requirement==='required')")]
        if field=='310' and code in self.death_allowed:
            if sub!=self.death_true[code]:
                return '-',refs+[lineof('lib/ediel/prodat/prodatDeathStatus.ts','export function deathCondition'),lineof('lib/ediel/rulebook/prodatDeathStatusPolicy.ts',"if(outbound&&condition===false)")]
            return 'D',refs+[lineof('lib/ediel/prodat/prodatDeathStatus.ts','export function deathCondition')]
        if code=='Z09' and sub!='E' and field in ('INVOICEE_GROUP','250','251','252','253','317','318'):
            return '-',refs+[lineof('lib/ediel/rulebook/prodatInvoiceePolicy.ts',"if (input.code === 'Z09' && subtype !== 'E')")]
        if code=='Z14' and sub=='N' and field in ('321','323'):
            return '-',refs+[lineof('lib/ediel/rulebook/prodatZ14Policy.ts',"if (subtype === 'N') for (const rule of contextFields)")]
        if code=='Z06' and sub in ('E','G') and field in ('214','218','259'):
            return 'O',refs+[lineof('lib/ediel/prodat/prodatDependentConditionEngine.ts',"if (code === 'Z06' && ['E','G'].includes(input.subtype ?? ''))")]
        if code=='Z13' and sub=='VH' and field=='321':
            return 'R',refs+[lineof('lib/ediel/prodat/render/validate.ts','prodat_z13vh_report_end_missing')]
        return st,refs
