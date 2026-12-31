"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const server_1 = require("react-dom/server");
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const ReadOnlyFirstSupply_1 = require("./ReadOnlyFirstSupply");
const summary = JSON.parse((0, node_fs_1.readFileSync)('synthetic.json', 'utf8'));
const ids = Array.from({ length: 9 }, (_, i) => '12341079-0000-4000-8000-00000000000' + i);
const [actor, company, binding, release, choiceVersion, customer, contract, other] = ids;
const proof = 'a'.repeat(64);
const ref = '0'.repeat(24);
function sample() {
    const draft = { selected: true, unique: true, company, customer, contract,
        customerReference: 'customer_' + ref + summary.customer, contractReference: 'contract_' + ref + summary.contract,
        consumption: true, unsigned: true, versionsBound: true, identityConfirmed: true, disputeClear: true,
        network: summary.network, edielId: summary.edielId, facilitySuffix: summary.facility, startMode: summary.mode, requestedStart: summary.requestedStart };
    const facts = { actor, company, binding, release, choiceVersion, selectedCompany: company,
        active: true, strictOwner: true, canWrite: true, authenticated: true, live: true, readinessChecked: true,
        approved: false, hasEarlierZ03: false, companyName: summary.company, paused: false, draft };
    const ownerStatus = { companyId: company, pending: false, allowed: false, bindingId: binding,
        choice: { bindingId: binding, version: choiceVersion, enabled: true } };
    const packet = { summary: { ...summary }, proof };
    const calls = [];
    const reader = { current: async () => ({ facts, beforeSignature: async (args) => {
                calls.push(args);
                return packet;
            } }) };
    const run = async () => {
        const html = (0, server_1.renderToStaticMarkup)(await (0, ReadOnlyFirstSupply_1.ReadOnlyFirstSupply)({ pageCompany: company, ownerStatus, reader }));
        strict_1.default.doesNotMatch(html, /<form|<input|<button|<a |href|privat@|token=|name="first_z03"/);
        for (const hidden of [...ids, proof, draft.customerReference, draft.contractReference])
            strict_1.default.ok(!html.includes(hidden));
        return html;
    };
    return { run, facts, draft, ownerStatus, calls, packet, reader };
}
(0, node_test_1.test)('exact SQL summary with authenticated four-argument read only', async () => {
    const f = sample(), html = await f.run();
    for (const shown of Object.values(summary).filter((v) => typeof v === 'string' && v !== summary.mode))
        strict_1.default.ok(html.includes(shown));
    strict_1.default.deepEqual(f.calls, [{ c: company, b: binding, u: customer, k: contract }]);
});
(0, node_test_1.test)('paused summary cannot authorize anything', async () => {
    const f = sample();
    f.packet.summary.paused = f.facts.paused = true;
    strict_1.default.match(await f.run(), /Utskick är pausade/);
});
(0, node_test_1.test)('earliest possible without fabricated date', async () => {
    const f = sample();
    f.packet.summary.mode = f.draft.startMode = 'earliest_possible';
    f.packet.summary.requestedStart = f.draft.requestedStart = null;
    strict_1.default.match(await f.run(), /Så snart som möjligt/);
});
for (const [target, changes] of Object.entries({
    ownerStatus: { allowed: true, pending: true, companyId: other, bindingId: other, choice: null },
    facts: { company: other, binding: other, selectedCompany: other, choiceVersion: other, strictOwner: false, active: false,
        live: false, readinessChecked: false, authenticated: false, canWrite: false, approved: true, hasEarlierZ03: true },
    draft: { company: other, unique: false, selected: false, consumption: false, unsigned: false, versionsBound: false, identityConfirmed: false,
        disputeClear: false, contractReference: contract, customerReference: customer },
})) {
    for (const [key, value] of Object.entries(changes))
        (0, node_test_1.test)(target + ' rejects ' + key + ' before SQL', async () => {
            const f = sample();
            Object.assign(f[target], { [key]: value });
            const html = await f.run();
            strict_1.default.ok(!html.includes(summary.customer));
            strict_1.default.equal(f.calls.length, 0);
        });
}
for (const [key, value] of Object.entries({ facility: '9999', customer: '00000203', contract: '00000204', network: 'Annan AB',
    edielId: '91100', company: 'Annat AB', paused: true, automatic: false, requestedStart: '2099-12-01',
    mode: 'earliest_possible', extra: 'privat@example.invalid' })) {
    (0, node_test_1.test)('holds changed summary ' + key, async () => {
        const f = sample();
        f.packet.summary[key] = value;
        strict_1.default.ok(!(await f.run()).includes(summary.customer));
        strict_1.default.equal(f.calls.length, 1);
    });
}
(0, node_test_1.test)('no disclosure on bad proof or unavailable session', async () => {
    const f = sample();
    f.packet.proof = 'invalid';
    strict_1.default.ok(!(await f.run()).includes(summary.customer));
    f.reader.current = async () => { throw Error('privat@example.invalid'); };
    strict_1.default.ok(!(await f.run()).includes(summary.customer));
});
