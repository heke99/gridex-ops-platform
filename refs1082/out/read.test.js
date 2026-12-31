"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const read_fixture_1 = require("./read.fixture");
(0, node_test_1.test)('exact SQL summary with authenticated four-argument read only', async () => {
    const f = (0, read_fixture_1.sample)(), html = await f.run();
    for (const shown of Object.values(read_fixture_1.summary).filter((v) => typeof v === 'string' && v !== read_fixture_1.summary.mode))
        strict_1.default.ok(html.includes(shown));
    strict_1.default.deepEqual(f.calls, [{ c: read_fixture_1.company, b: read_fixture_1.binding, u: read_fixture_1.customer, k: read_fixture_1.contract }]);
});
(0, node_test_1.test)('paused summary cannot authorize anything', async () => {
    const f = (0, read_fixture_1.sample)();
    f.packet.summary.paused = f.facts.paused = true;
    strict_1.default.match(await f.run(), /Utskick är pausade/);
});
(0, node_test_1.test)('earliest possible without fabricated date', async () => {
    const f = (0, read_fixture_1.sample)();
    f.packet.summary.mode = f.draft.startMode = 'earliest_possible';
    f.packet.summary.requestedStart = f.draft.requestedStart = null;
    strict_1.default.match(await f.run(), /Så snart som möjligt/);
});
for (const [target, changes] of Object.entries({
    ownerStatus: { allowed: true, pending: true, companyId: read_fixture_1.other, bindingId: read_fixture_1.other, choice: null },
    facts: { company: read_fixture_1.other, binding: read_fixture_1.other, selectedCompany: read_fixture_1.other, choiceVersion: read_fixture_1.other, strictOwner: false, active: false,
        live: false, readinessChecked: false, authenticated: false, canWrite: false, approved: true, hasEarlierZ03: true },
    draft: { company: read_fixture_1.other, unique: false, selected: false, consumption: false, unsigned: false, versionsBound: false, identityConfirmed: false,
        disputeClear: false, contractReference: read_fixture_1.contract, customerReference: read_fixture_1.customer },
})) {
    for (const [key, value] of Object.entries(changes))
        (0, node_test_1.test)(target + ' rejects ' + key + ' before SQL', async () => {
            const f = (0, read_fixture_1.sample)();
            Object.assign(f[target], { [key]: value });
            const html = await f.run();
            strict_1.default.ok(!html.includes(read_fixture_1.summary.customer));
            strict_1.default.equal(f.calls.length, 0);
        });
}
for (const [key, value] of Object.entries({ facility: '9999', customer: '00000203', contract: '00000204', network: 'Annan AB',
    edielId: '91100', company: 'Annat AB', paused: true, automatic: false, requestedStart: '2099-12-01',
    mode: 'earliest_possible', extra: 'privat@example.invalid' })) {
    (0, node_test_1.test)('holds changed summary ' + key, async () => {
        const f = (0, read_fixture_1.sample)();
        f.packet.summary[key] = value;
        strict_1.default.ok(!(await f.run()).includes(read_fixture_1.summary.customer));
        strict_1.default.equal(f.calls.length, 1);
    });
}
(0, node_test_1.test)('no disclosure on bad proof or unavailable session', async () => {
    const f = (0, read_fixture_1.sample)();
    f.packet.proof = 'invalid';
    strict_1.default.ok(!(await f.run()).includes(read_fixture_1.summary.customer));
    f.reader.current = async () => { throw Error('privat@example.invalid'); };
    strict_1.default.ok(!(await f.run()).includes(read_fixture_1.summary.customer));
});
function computed() {
    const f = (0, read_fixture_1.sample)();
    f.packet.summary.mode = f.draft.startMode = 'earliest_possible';
    const calculation = { source: 'internal_offer_switch', startsAt: read_fixture_1.summary.requestedStart,
        expectedStart: read_fixture_1.summary.requestedStart, calculatedEarliest: read_fixture_1.summary.requestedStart };
    Object.assign(f.draft, { calculation });
    return { ...f, calculation };
}
(0, node_test_1.test)('shows calculated earliest only as a computation from the bound internal switch date', async () => {
    const html = await computed().run();
    strict_1.default.match(html, /Beräknad tidigaste start är 2099-11-01/);
    strict_1.default.match(html, /Önskad start<\/dt><dd>Så snart som möjligt/);
});
for (const [k, v] of Object.entries({ source: 'web', startsAt: '2099-10-10', expectedStart: null,
    calculatedEarliest: '2099-11-02', additional: true })) {
    (0, node_test_1.test)('invalid internal calculation ' + k, async () => {
        const f = computed();
        Object.assign(f.calculation, { [k]: v });
        strict_1.default.doesNotMatch(await f.run(), /Beräknad|00000103/);
        strict_1.default.equal(f.calls.length, 0);
    });
}
for (const key of ['unproven', 'different_packet', 'missing_proof', 'non_earliest', 'omitted_date']) {
    (0, node_test_1.test)('no inferred date with ' + key, async () => {
        const f = computed();
        if (key === 'unproven')
            Object.assign(f.draft, { calculation: undefined });
        if (key === 'different_packet')
            f.packet.summary.requestedStart = null;
        if (key === 'missing_proof')
            f.packet.proof = '';
        if (key === 'non_earliest')
            f.packet.summary.mode = f.draft.startMode = 'specific_date';
        if (key === 'omitted_date')
            f.packet.summary.requestedStart = f.draft.requestedStart = null;
        strict_1.default.doesNotMatch(await f.run(), /Beräknad|00000103|2099-11-01/);
    });
}
for (const [key, value] of Object.entries({ actor: read_fixture_1.other, company: read_fixture_1.other, binding: read_fixture_1.other, snapshot: read_fixture_1.other,
    customer: read_fixture_1.other, contract: read_fixture_1.other, sourceHash: null, versionHash: null, uniqueRow: false,
    customerReference: 'customer_' + 'c'.repeat(24) + '00000103', contractReference: 'contract_' + '0'.repeat(24) + '00000104',
    customerSuffixMatches: 2, contractSuffixMatches: 0, unchecked: true })) {
    (0, node_test_1.test)('read blocks reference mismatch ' + key, async () => {
        const f = (0, read_fixture_1.sample)();
        Object.assign(f.facts.references, { [key]: value });
        strict_1.default.ok(!(await f.run()).includes(read_fixture_1.summary.customer));
        strict_1.default.equal(f.calls.length, 0);
    });
}
