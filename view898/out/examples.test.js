"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const jsx_runtime_1 = require("react/jsx-runtime");
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const server_1 = require("react-dom/server");
const OwnerPreview_1 = require("./OwnerPreview");
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const owner = { actorId: id(1), companyId: id(2), bindingId: id(3), releaseId: id(4) };
const access = { actorId: id(1), selectedCompanyId: id(2), pageCompanyId: id(2), releaseId: id(4), authenticated: true,
    activeProduction: true, selectionConfirmed: true, companyAccess: true, owner: { ...owner, current: true, mode: 'strict' } };
const scope = { ...owner, customerId: id(5), contractId: id(6), siteId: id(7), gridOwnerActorId: id(8),
    contractHash: 'a'.repeat(64), current: true };
const selection = { ...scope, company: 'Exempel El AB', customerNo: 'K-501', contractNo: 'A-173', siteSuffix: '0042', gridOwner: 'Provnät AB' };
const record = { ...scope, oneMatch: true, outboundFrozen: false };
const reviewed = { address: 'kund@example.invalid', bindingId: id(3), id: id(9), basis: 'b'.repeat(64), channel: 'customer_email', purpose: 'contract.signature_requested' };
const firstMail = { ...record, ...reviewed, reviewed, address: 'kund@example.invalid', verifiedContact: true,
    status: 'queued', attempts: 0, otherWaiting: 0, firstReceipt: false, reserved: false, uncertain: false };
const firstZ03 = { ...record, purpose: 'first_production_prodat_z03', mode: 'consumption', signed: false, disputed: false,
    earlierMessages: 0, allowed: false, pending: false, automation: true, sourceHash: 'c'.repeat(64), currentHash: 'c'.repeat(64) };
const render = (patch = {}) => (0, server_1.renderToStaticMarkup)((0, jsx_runtime_1.jsx)(OwnerPreview_1.OwnerPreview, { access, selection, firstMail, firstZ03, ...patch }));
const example = render();
const uncertain = render({ firstMail: { ...firstMail, uncertain: true }, firstZ03: { ...firstZ03, pending: true } });
(0, node_test_1.test)('visar två olika ändamål med kövarning, utan sändningsfunktion eller dolda id', () => {
    for (const text of ['Exempel El AB', 'K-501', 'A-173', '0042', 'kund@example.invalid', 'redan i kön', 'före signering', 'Första Z03', 'Inbjudan till signering', 'Osignerat förbrukningsavtal'])
        strict_1.default.ok(example.includes(text));
    strict_1.default.doesNotMatch(example, /<(script|form|button|a |input|iframe)|00000000-|[a-f0-9]{64}/i);
});
for (const change of [{ actorId: id(99) }, { selectedCompanyId: id(99) }, { pageCompanyId: id(99) }, { releaseId: id(99) },
    { authenticated: false }, { selectionConfirmed: false }, { companyAccess: false }, { activeProduction: false },
    { owner: null }, { owner: { ...access.owner, current: false } }, { owner: { ...access.owner, mode: 'delegated' } }]) {
    (0, node_test_1.test)('dölj allt vid avvikelse i ' + Object.keys(change)[0], () => {
        const result = render({ access: { ...access, ...change } });
        strict_1.default.match(result, /Avvakta/);
        strict_1.default.doesNotMatch(result, /Exempel|Provnät|K-501|kund@|A-173|0042|Första Z03/);
    });
}
for (const key of Object.keys(scope))
    (0, node_test_1.test)('inga underlagsdetaljer vid avvikande ' + key, () => {
        const changed = key === 'contractHash' ? 'd'.repeat(64) : key === 'current' ? false : id(99);
        const result = render({ firstMail: { ...firstMail, [key]: changed }, firstZ03: { ...firstZ03, [key]: changed } });
        strict_1.default.doesNotMatch(result, /kund@|Provnät|Osignerat/);
    });
(0, node_test_1.test)('inget råinnehåll från felaktigt eller oklart mejl', () => {
    for (const change of [{ purpose: 'other' }, { id: id(91) }, { basis: 'e'.repeat(64) }, { verifiedContact: false }, { oneMatch: false },
        { status: 'sent' }, { attempts: 1 }, { firstReceipt: true }, { uncertain: true }, { reserved: true }, { body: 'raw secret' },
        { purpose: '__proto__', reviewed: { ...reviewed, purpose: '__proto__' } }]) {
        const result = render({ firstMail: { ...firstMail, ...change } });
        strict_1.default.doesNotMatch(result, /kund@|raw secret|Inbjudan till signering/);
        strict_1.default.match(result, /Mejlet är spärrat här/);
    }
});
(0, node_test_1.test)('ändrat avtal, pågående överföring och osäkert besked stoppar Z03', () => {
    for (const change of [{ sourceHash: 'e'.repeat(64) }, { pending: true }, { signed: true }, { disputed: true }, { allowed: true },
        { oneMatch: false }, { earlierMessages: 1 }, { automation: null }, { mode: 'production' }]) {
        const result = render({ firstZ03: { ...firstZ03, ...change } });
        strict_1.default.doesNotMatch(result, /Provnät|Osignerat/);
        strict_1.default.match(result, /Avvakta med signering/);
    }
});
(0, node_test_1.test)('nätägarmejl, paus, andra köposter och avstängd Z03 är olika lägen', () => {
    const proof = { ...reviewed, address: 'grid@example.invalid', purpose: 'metering_values_request', channel: 'manual_email' };
    const result = render({ firstMail: { ...firstMail, ...proof, reviewed: proof, address: 'grid@example.invalid',
            status: 'blocked_tenant_state', otherWaiting: 1, outboundFrozen: true }, firstZ03: { ...firstZ03, automation: false } });
    for (const text of ['saknade mätvärden', 'grid@example.invalid', 'Mejlet är stoppat', 'pausade', 'Fler mejl', 'Automatiken är av'])
        strict_1.default.ok(result.includes(text));
    strict_1.default.doesNotMatch(result, /kund@|Inbjudan/);
});
(0, node_test_1.test)('kort siffra i juridiskt namn är tillåten både för bolag och nätägare', () => {
    const text = render({ selection: { ...selection, company: 'Gridex El 2', gridOwner: 'Nät 2026 AB' } });
    strict_1.default.ok(text.includes('Gridex El 2'));
    strict_1.default.ok(text.includes('Nät 2026 AB'));
});
for (const name of ['Exempel REDACTED_NUMBER', 'Exempel 00 00 00 00 00', 'Exempel 00000000-0000',
    'Exempel 000.000.0000', 'Exempel 00000', 'Exempel ００００００００００', '0000', 'kund@example.invalid', 'Nät +46 00 000 00 00']) {
    (0, node_test_1.test)('fel typ av namn får inte lämna vyn, fall ' + name.length, () => {
        for (const field of ['company', 'gridOwner']) {
            const result = render({ selection: { ...selection, [field]: name } });
            strict_1.default.match(result, /Avvakta/i);
            strict_1.default.ok(!result.includes(name));
            strict_1.default.doesNotMatch(result, /K-501|kund@|A-173/);
        }
    });
}
(0, node_test_1.test)('bara en kontrollerad signeringsinbjudan visar instruktionen för signering', () => {
    strict_1.default.match(example, /Kontrollera båda besluten innan kunden får möjlighet att signera/);
    strict_1.default.doesNotMatch(uncertain, /signeringslänk|Kontrollera båda besluten/);
    for (const [channel, purpose] of [['manual_email', 'metering_values_request'],
        ['manual_email', 'facility_identifier_lookup'], ['customer_email', 'contract.confirmation_sent']]) {
        const proof = { ...reviewed, channel, purpose };
        const result = render({ firstMail: { ...firstMail, ...proof, reviewed: proof } });
        strict_1.default.doesNotMatch(result, /signeringslänk|Kontrollera båda besluten/);
        strict_1.default.match(result, /redan i kön/);
        strict_1.default.match(result, /Ditt ja för just den här kunden och avtalet behövs före signering/);
    }
});
for (const [channel, purpose, address] of [
    ['customer_email', 'contract.signature_requested', 'kund@example.invalid'],
    ['customer_email', 'contract.confirmation_sent', 'kund@example.invalid'],
    ['manual_email', 'metering_values_request', 'grid@example.invalid'],
    ['manual_email', 'facility_identifier_lookup', 'grid@example.invalid'],
]) {
    const proof = { ...reviewed, channel, purpose, address };
    const mail = { ...firstMail, ...proof, reviewed: proof };
    (0, node_test_1.test)('oförändrad adress för ' + purpose, () => {
        const result = render({ firstMail: mail });
        strict_1.default.ok(result.includes(address));
        strict_1.default.ok(result.includes('redan i kön'));
    });
    for (const field of ['queue', 'reviewed']) {
        (0, node_test_1.test)('avvikande eller saknad adress på ' + field + ' för ' + purpose, () => {
            for (const value of [undefined, null, '', 'fel', 'annan@example.invalid', address.toUpperCase(), ' ' + address, address + ' ']) {
                const row = field === 'queue' ? { ...mail, address: value } : { ...mail, reviewed: { ...proof, address: value } };
                const result = render({ firstMail: row });
                strict_1.default.match(result, /Mejlet är spärrat här/);
                strict_1.default.doesNotMatch(result, /@|redan i kön|signeringslänk/);
                strict_1.default.match(result, /Osignerat förbrukningsavtal/);
            }
        });
    }
}
// Only synthetic rendered output with placeholders. No session or record travels with the HTML.
(0, node_test_1.test)('statisk visning utan identifierare, val, spårning eller nätåtkomst', () => {
    const customer = example
        .replace('Exempel El AB', 'Exempelbolaget')
        .replace('Kund K-501 · Avtal A-173 · Anläggningen slutar på 0042', 'Samma kund, avtal och anläggning för båda besluten')
        .replace('kund@example.invalid', '[mejladressen är dold]')
        .replace('Provnät AB', '[nätägaren är dold]')
        .replace('Förhandsvisning · Inget sparas eller skickas här', 'Förhandsvisning · Bara påhittade provdata');
    const html = `<!doctype html>
<html lang="sv"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';form-action 'none';base-uri 'none'">
<title>Första mejlet och första Z03 · Påhittade provdata</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#16363d;font:1rem/1.5 system-ui,sans-serif;background:#f3f6f7}
main{width:min(66rem,100%);margin:auto;padding:clamp(1.1rem,4vw,3rem)}
header{margin-bottom:2rem;padding:.8rem 0;border-bottom:1px solid #aac2c6;font-weight:650}
strong{font-size:.92rem;color:#00595d;background:#daf2ea;display:inline-block;padding:.35rem .7rem;border-radius:.5rem}
h1,h2{line-height:1.25;letter-spacing:-.02em}h1{font-size:clamp(1.6rem,4vw,2rem);margin:.8rem 0 .4rem}
h2{font-size:1.35rem;margin:0 0 1.4rem}section>p{margin:.4rem 0}section>p:last-child{margin-top:1.2rem}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr));gap:1.2rem;margin-top:1.6rem}
article{border:1px solid #d5e0e1;border-top:4px solid #187261;background:white;padding:clamp(1rem,3vw,1.8rem);border-radius:.7rem;overflow-wrap:anywhere}
article+article{border-top-color:#26588c}dl{padding-bottom:.45rem;border-bottom:1px solid #e0e6ea}
dt{font-weight:600;color:#415969;font-size:.9rem}dd{margin:0 0 .75rem}.hold{border-left:.25rem solid #984b0a;color:#673009;background:#fff2dd;padding:.9rem}
aside{margin-top:1.4rem;padding:1.1rem;background:#e4ecef;border-radius:.5rem}aside p,article p:last-child{margin-bottom:0}
@media print{body{background:white;font-size:10pt}main{padding:0}article,aside{break-inside:avoid}.cards{grid-template-columns:1fr 1fr}}
</style></head>
<body><main><header>Ägarens två beslut · Ingenting går att godkänna, spara eller skicka här</header>
${customer}
<aside><b>Om adressen ändras</b><p>Om mottagaradressen saknas eller skiljer sig från underlaget visas en spärr i stället för mejlets uppgifter. Kontrollera mottagaren och köposten i appen. Vänta med ett nytt försök om du är osäker på om mejlet redan har skickats.</p></aside>
</main></body></html>\n`;
    strict_1.default.match(html, /Bara påhittade provdata/);
    strict_1.default.match(html, /Mejlet ligger redan i kön/);
    strict_1.default.match(html, /Ditt ja för just den här kunden/);
    strict_1.default.doesNotMatch(html, /<(script|form|button|a\b|input|img|object|embed|iframe|link|select|textarea)\b|\s(?:id|src|href|name="(?!viewport)|on\w+)=|https?:|@example|url\(|[a-f0-9]{64}|00000000-|K-501|A-173|0042|Exempel El AB|Provnät AB/i);
    (0, node_fs_1.writeFileSync)('preview.html', html, { mode: 0o600 });
});
