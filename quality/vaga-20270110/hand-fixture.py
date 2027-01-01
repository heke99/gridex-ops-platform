"""Läs in provbolag, påhittad kund och nätägare. Skriv endast den nya provhjälparen."""
from pathlib import Path
helpers = Path('__tests__/helpers')
src = (helpers/'agentSupplyChain.ts').read_text()
we = (helpers/'websiteDraftApplication.ts').read_text()
def replace(start, end, new):
    global src
    a = src.index(start)
    b = src.index(end, a)
    src = src[:a] + new + src[b:]
# Behåll befintlig underskrift, pris och villkor när nätägaren kopplas in.
replace("    const version = web?.version", "    const point = intake?", """
    if (!intake) throw Error('Avtalet ska redan vara skrivet.')
    const [{ price, version }] = await rows<{ price: string; version: string }>(
      "select contract_price_snapshot_id as price, price_plan_version_id as version from customer_contracts where id=$1 and company_id=$2 and customer_id=$3 and status='signed' and signed_at is not null",
      [contract,c.id,customer])
    expect(price).toBeTruthy()
    expect(version).toBeTruthy()
""")
replace("      if (!intake.signSaved) await seed(`update customer_contracts set status='signed'", "    await seed(`insert into supplier_switch_requests", "    }\n")
src += "\nexport function synthetic(c: Principal) {\n  const business = false\n" + we[we.index("  const point = ["):we.index("  const rawBody = ")] + "  return { point, identity, email, address }\n}\n"
# Samma energi per timme, men mer under de dyrare kvartarna. Timmedel och kvartsviktning ska ge olika belopp.
meter = (helpers/'agentMeterDay.ts').read_text()
assert meter.count('() => String(kwh), true, options.quarter') == 1
meter = meter.replace('() => String(kwh), true, options.quarter',
                      'i => String(options.quarter ? kwh * (0.25 + 0.5 * (i % 4)) : kwh), true, options.quarter')
(helpers/'handMeterDay.ts').write_text(meter)
(helpers/'handSupply.ts').write_text(src.replace("from './agentMeterDay'", "from './handMeterDay'"))
