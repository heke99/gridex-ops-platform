"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const server_1 = require("react-dom/server");
const FirstSupplyReview_1 = require("./FirstSupplyReview");
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const key = { company: id(100), actor: id(1), contract: id(104), customer: id(103), release: id(107), binding: id(102) };
const authorized = { ...key, active: true, operator: true, approved: false, selectedCompany: key.company, pageCompany: key.company, disputeClear: true, canWrite: true, hasEarlierZ03: false };
const summary = JSON.parse((0, node_fs_1.readFileSync)('synthetic.json', 'utf8')), proof = 'a'.repeat(64);
const response = { summary, proof };
function session(auth = authorized, result = response) {
    let reads = 0, writes = 0;
    return { authorize: async () => auth, review: async () => { reads++; return result; }, confirm: async () => { writes++; return true; }, counts: () => [reads, writes] };
}
const form = () => { const f = new FormData(); f.append('first_z03', 'approve'); return f; };
const view = async (source, interactive = true) => (0, server_1.renderToStaticMarkup)(await (0, FirstSupplyReview_1.FirstSupplyReview)({ source, expected: key, action: interactive ? async () => { } : undefined }));
(0, node_test_1.test)('reads exact synthetic SQL projection with no contact fields or identities', async () => {
    const source = session(), html = await view(source, false);
    strict_1.default.match(html, /Provhandel AB/);
    strict_1.default.match(html, /Provnät AB/);
    strict_1.default.match(html, /0017/);
    strict_1.default.match(html, /2099-11-01/);
    for (const s of [...Object.values(key), proof, '<form', '<button', '<input', '@', '735999'])
        strict_1.default.ok(!html.includes(s));
    const paused = await view(session(authorized, { proof, summary: { ...summary, paused: true } }), false);
    strict_1.default.match(paused, /pausade/);
    strict_1.default.doesNotMatch(paused, /<form/);
    (0, node_fs_1.writeFileSync)('both.html', html + paused);
    strict_1.default.deepEqual(source.counts(), [1, 0]);
});
(0, node_test_1.test)('one deliberate unchecked choice, no mail', async () => {
    const source = session(), html = await view(source);
    strict_1.default.match(html, /name="first_z03"/);
    strict_1.default.match(html, /required/);
    strict_1.default.doesNotMatch(html, /checked|customer_id|contract_id/);
    strict_1.default.deepEqual(source.counts(), [1, 0]);
    strict_1.default.equal(await (0, FirstSupplyReview_1.decide)(source, key, proof, form()), 'saved');
    strict_1.default.deepEqual(source.counts(), [2, 1]);
});
for (const [field, old] of Object.entries(authorized))
    (0, node_test_1.test)('changed or missing authority ' + field, async () => {
        for (const bad of [{ ...authorized, [field]: typeof old === 'boolean' ? !old : id(888) }, { ...authorized, [field]: undefined }]) {
            const source = session(bad);
            strict_1.default.doesNotMatch(await view(source), /<form|Provhandel/);
            strict_1.default.equal(await (0, FirstSupplyReview_1.decide)(source, key, proof, form()), 'blocked');
            strict_1.default.deepEqual(source.counts(), [0, 0]);
        }
    });
for (const [field, bad] of Object.entries({ company: 'Person REDACTED_NUMBER', network: '<i>text</i>', edielId: '91100', facility: '012345678901234567', customer: '1234567890', contract: 'a@b.c', automatic: null, requestedStart: '2026-02-29', mode: 'earliest_possible', paused: true, extra: 'leak' }))
    (0, node_test_1.test)('blocks ' + field, async () => {
        const source = session(authorized, { summary: { ...summary, [field]: bad }, proof });
        strict_1.default.doesNotMatch(await view(source), /<form|leak/);
        strict_1.default.equal(await (0, FirstSupplyReview_1.decide)(source, key, proof, form()), 'blocked');
        strict_1.default.equal(source.counts()[1], 0);
    });
(0, node_test_1.test)('wrong decision, double value, untrusted keys and stale proof', async () => {
    const source = session();
    for (const f of [new FormData(), ...['first_z03', 'customer_id', 'proof', 'contract_id', 'actor', 'email'].map(k => { const f = form(); f.append(k, 'approve'); return f; })])
        strict_1.default.equal(await (0, FirstSupplyReview_1.decide)(source, key, proof, f), 'blocked');
    strict_1.default.equal(await (0, FirstSupplyReview_1.decide)(source, key, 'b'.repeat(64), form()), 'blocked');
    strict_1.default.deepEqual(source.counts(), [1, 0]);
});
(0, node_test_1.test)('uncertain response is never retried', async () => {
    let count = 0;
    const source = { ...session(), confirm: async () => { count++; throw Error('unknown'); } };
    strict_1.default.equal(await (0, FirstSupplyReview_1.decide)(source, key, proof, form()), 'reload');
    strict_1.default.equal(count, 1);
});
(0, node_test_1.test)('unknown or false response cannot be treated as owner confirmation', async () => {
    strict_1.default.equal(await (0, FirstSupplyReview_1.decide)({ ...session(), confirm: async () => false }, key, proof, form()), 'blocked');
});
