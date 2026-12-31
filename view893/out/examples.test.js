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
const reviewed = { bindingId: id(3), id: id(9), basis: 'b'.repeat(64), channel: 'customer_email', purpose: 'contract.signature_requested' };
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
    const proof = { ...reviewed, purpose: 'metering_values_request', channel: 'manual_email' };
    const result = render({ firstMail: { ...firstMail, ...proof, reviewed: proof, address: 'grid@example.invalid',
            status: 'blocked_tenant_state', otherWaiting: 1, outboundFrozen: true }, firstZ03: { ...firstZ03, automation: false } });
    for (const text of ['saknade mätvärden', 'grid@example.invalid', 'Mejlet är stoppat', 'pausade', 'Fler mejl', 'Automatiken är av'])
        strict_1.default.ok(result.includes(text));
    strict_1.default.doesNotMatch(result, /kund@|Inbjudan/);
});
for (const [file, body] of [['preview', example], ['uncertain', uncertain]]) {
    (0, node_fs_1.writeFileSync)(file + '.html', `<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';form-action 'none'"><title>Två ägarbeslut</title><style>body{max-width:62rem;padding:1.75rem;margin:auto;background:#f4f7f9;font:1rem/1.5 system-ui;color:#172c40}strong{color:#075e61}h1{font-size:2rem;margin:.75rem 0}h2{font-size:1.25rem;margin:0}dt{font-weight:600;color:#485765}dd{margin:0 0 .65rem}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr));gap:1rem}article{padding:1.4rem;background:white;border:1px solid #d6e0e8;border-radius:1rem;overflow-wrap:anywhere}.hold{border-left:.25rem solid #a34a10;color:#633008;background:#fff2dd;padding:.9rem}</style><main>${body}</main></html>`, { mode: 0o600 });
}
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
