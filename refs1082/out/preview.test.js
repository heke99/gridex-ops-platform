"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const read_fixture_1 = require("./read.fixture");
const subject_fixture_1 = require("./subject.fixture");
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const server_1 = require("react-dom/server");
const firstContractMail_1 = require("./firstContractMail");
const ids = Array.from({ length: 10 }, (_, i) => '12341071-0000-4000-8000-' + ('00000000000' + i).slice(-12));
const [actor, company, binding, snapshot, customer, contract, request, outbox, other] = ids;
const signature = 'contract.signature_requested', confirmation = 'contract.confirmation_sent';
const basis = 'a'.repeat(64), proof = 'b'.repeat(64), contractHash = 'c'.repeat(64);
const address = 'referens@example.invalid';
const fake = (purpose) => {
    const invite = purpose === signature;
    const selection = { ...(0, subject_fixture_1.synthetic)({ actor, company, binding, snapshot, customer, contract }, invite), actor, company, binding, snapshot, customer, contract, request, outbox, purpose,
        site: ids[9], gridOwnerActor: ids[8], expectedAddress: address, expectedBasis: basis, pageCompany: company, selectedCompany: company, companyName: 'Provhandel AB', active: true, strictOwner: true,
        authenticated: true, canWrite: true, frozen: false, unique: true, reviewedContract: true, verifiedContact: true,
        uncertain: false, priorReceipt: false, reserved: false, attempts: 0, status: invite ? 'blocked_tenant_state' : 'queued', otherWaiting: 2 };
    const reviewed = { id: outbox, bindingId: binding, channel: 'customer_email', purpose, basis, address };
    const response = { data: invite ? { reviewed, signatureBasis: proof, contractHash } : { reviewed, confirmationBasis: proof }, status: 200, error: null };
    const receipt = { data: { companyId: company, bindingId: binding, id: outbox, purpose, saved: true }, status: 200, error: null };
    const field = invite ? 'confirm_invitation' : 'confirm_receipt';
    const form = new FormData();
    form.append(field, 'approve');
    const attempts = [];
    const calls = [];
    const source = { current: async () => ({ selection, rpc: async (name, args) => {
                calls.push({ name, args });
                if (name === 'gridex_review_first_contract_mail_v1')
                    return response;
                attempts.push({ name, args });
                if (receipt.status === 0)
                    throw Error('offline');
                return receipt;
            } }) };
    const render = async (inspect) => {
        let seen = '';
        const v = await (0, firstContractMail_1.FirstContractMail)({ source, action: async (hash) => { seen = hash; } });
        const html = (0, server_1.renderToStaticMarkup)(v);
        if (v.type === 'section') {
            const action = v.props.children.find((n) => n.type === 'form').props.action;
            await action(form);
            strict_1.default.match(seen, /^[0-9a-f]{64}$/);
            inspect?.(html);
            strict_1.default.ok(html.includes(address));
            for (const ref of [selection.references.customerReference, selection.references.contractReference]) {
                strict_1.default.ok(html.includes('…' + ref.slice(-8)));
                strict_1.default.ok(!html.includes(ref));
            }
            for (const value of [customer, contract])
                strict_1.default.ok(!html.includes('…' + value.slice(-8)));
            for (const value of [selection.references.sourceHash, selection.references.versionHash])
                strict_1.default.ok(!html.includes(value));
            strict_1.default.ok(html.includes(invite ? 'återuppta' : 'köat'));
            strict_1.default.doesNotMatch(html, /checked=|type="hidden"|href=|sign\/contract/);
            for (const secret of [seen, proof, basis, contractHash, ...ids])
                strict_1.default.ok(!html.includes(secret));
        }
        else
            strict_1.default.ok(!html.includes(address));
        return seen;
    };
    return { source, selection, response, receipt, reviewed, field, form, attempts, calls, render };
};
for (const type of [signature, confirmation]) {
    (0, node_test_1.test)(type + ' binds the exact pending id, scope and both current proofs', async () => {
        const f = fake(type), seen = await f.render();
        strict_1.default.equal(f.attempts.length, 0);
        strict_1.default.equal(await (0, firstContractMail_1.confirmFirstContractMail)(f.source, seen, f.form), 'saved');
        const args = { p_company: company, p_binding: binding, p_snapshot: snapshot, p_customer: customer, p_contract: contract,
            p_request: request, p_id: outbox, p_purpose: type };
        const read = { name: 'gridex_review_first_contract_mail_v1', args };
        strict_1.default.deepEqual(f.calls, [read, read, { name: 'gridex_confirm_first_contract_mail_v1', args: { ...args,
                    p_basis: basis, p_proof: proof, p_contract_hash: type === signature ? contractHash : null, p_confirm: true } }]);
        strict_1.default.equal(f.attempts.length, 1);
    });
    for (const [key, value] of Object.entries({ site: ids[7], gridOwnerActor: ids[7], expectedAddress: 'annat@example.invalid', expectedBasis: proof, actor: other, company: other, binding: other, snapshot: other, customer: other, contract: other,
        request: other, outbox: other, purpose: 'contract.cooling_off_sent', pageCompany: other, selectedCompany: other,
        authenticated: false, active: false, unique: false, strictOwner: false, canWrite: false, verifiedContact: false, reviewedContract: false,
        priorReceipt: true, frozen: true, uncertain: true, reserved: true, attempts: 1, status: 'sent', otherWaiting: 3, companyName: 'Ändrad AB' })) {
        (0, node_test_1.test)(type + ' changed selection ' + key, async () => {
            const f = fake(type), seen = await f.render();
            Object.assign(f.selection, { [key]: value });
            strict_1.default.equal(await (0, firstContractMail_1.confirmFirstContractMail)(f.source, seen, f.form), 'blocked');
            strict_1.default.equal(f.attempts.length, 0);
        });
    }
    for (const [key, value] of Object.entries({ address: 'ny@example.invalid', id: other, bindingId: other, basis: 'd'.repeat(64),
        channel: 'manual_email', purpose: 'contract.application_received', additional: 'private' })) {
        (0, node_test_1.test)(type + ' changed preview ' + key, async () => {
            const f = fake(type), seen = await f.render();
            Object.assign(f.reviewed, { [key]: value });
            strict_1.default.equal(await f.render(), '');
            strict_1.default.equal(await (0, firstContractMail_1.confirmFirstContractMail)(f.source, seen, f.form), 'blocked');
            strict_1.default.equal(f.attempts.length, 0);
        });
    }
    for (const key of ['other-packet', 'unknown', 'error', '204', 'proof', 'contract', 'off', 'doubled', 'foreign', 'wrong-purpose', 'wrong-hash', 'wrong-binding', 'changed-address', 'changed-basis']) {
        (0, node_test_1.test)(type + ' blocks ' + key, async () => {
            const f = fake(type);
            let seen = await f.render();
            if (key === 'other-packet')
                f.response.data = fake(type === signature ? confirmation : signature).response.data;
            if (key === 'unknown')
                Object.assign(f.response, { data: null });
            if (key === 'error')
                f.response.error = Error('read');
            if (key === '204')
                f.response.status = 204;
            if (key === 'proof')
                Object.assign(f.response.data, { [type === signature ? 'signatureBasis' : 'confirmationBasis']: 'e'.repeat(64) });
            if (key === 'contract')
                Object.assign(f.response.data, { contractHash: 'e'.repeat(64) });
            if (key === 'off')
                f.form.delete(f.field);
            if (key === 'doubled')
                f.form.append(f.field, 'approve');
            if (key === 'foreign')
                f.form.append('p_id', other);
            if (key === 'wrong-purpose') {
                f.form.delete(f.field);
                f.form.append(type === signature ? 'confirm_receipt' : 'confirm_invitation', 'approve');
            }
            if (key === 'wrong-hash')
                seen = proof;
            if (key === 'changed-address')
                f.reviewed.address = f.selection.expectedAddress = 'annat@example.invalid';
            if (key === 'changed-basis')
                f.reviewed.basis = f.selection.expectedBasis = proof;
            if (key === 'wrong-binding') {
                f.reviewed.id = other;
                f.selection.outbox = other;
            }
            strict_1.default.equal(await (0, firstContractMail_1.confirmFirstContractMail)(f.source, seen, f.form), 'blocked');
            strict_1.default.equal(f.attempts.length, 0);
        });
    }
    for (const [key, value] of Object.entries({ companyId: other, bindingId: other, id: other, purpose: 'contract.cooling_off_sent',
        saved: false, unexpected: 1, status: 0, error: 'offline' })) {
        (0, node_test_1.test)(type + ' refuses ambiguous acknowledgement ' + key, async () => {
            const f = fake(type), seen = await f.render();
            Object.assign(['status', 'error'].includes(key) ? f.receipt : f.receipt.data, { [key]: value });
            strict_1.default.equal(await (0, firstContractMail_1.confirmFirstContractMail)(f.source, seen, f.form), 'reload');
            strict_1.default.equal(f.attempts.length, 1);
        });
    }
}
(0, node_test_1.test)('no disclosure with invalid owner or unproven recipient', async () => {
    for (const key of ['strictOwner', 'active', 'verifiedContact', 'authenticated']) {
        const f = fake(signature);
        Object.assign(f.selection, { [key]: false });
        strict_1.default.equal(await f.render(), '');
        strict_1.default.equal(f.calls.length, 0);
    }
    const f = fake(confirmation);
    f.reviewed.address = 'invalid';
    strict_1.default.equal(await f.render(), '');
    strict_1.default.equal(f.calls.length, 1);
});
for (const p of [signature, confirmation]) {
    const identity = { actor: other, company: other, binding: other, snapshot: other, customer: other, contract: other,
        sourceHash: proof, versionHash: basis, customerReference: 'customer_' + 'a'.repeat(24) + '00000103',
        contractReference: 'contract_' + 'b'.repeat(24) + '00000104', extra: 1 };
    for (const [name, mods] of Object.entries({
        decision: { ...identity, approved: false, state: p === signature ? 'receipt' : 'unknown', signed: p === signature },
        references: { ...identity, customerSuffixMatches: 2, contractSuffixMatches: 0, uniqueRow: false }
    })) {
        for (const [key, value] of Object.entries(mods))
            (0, node_test_1.test)(p + ' refuses mixed ' + name + '.' + key, async () => {
                const f = fake(p);
                Object.assign(f.selection[name], { [key]: value });
                strict_1.default.equal(await f.render(), '');
                strict_1.default.equal(f.calls.length, 0);
            });
    }
    for (const [key, value] of Object.entries(identity))
        (0, node_test_1.test)(p + ' all evidence changed together ' + key, async () => {
            const f = fake(p);
            const seen = await f.render();
            Object.assign(f.selection.references, { [key]: value });
            Object.assign(f.selection.decision, { [key]: value });
            strict_1.default.equal(await (0, firstContractMail_1.confirmFirstContractMail)(f.source, seen, f.form), 'blocked');
            strict_1.default.equal(f.attempts.length, 0);
        });
}
(0, node_test_1.test)('confirmation remains reviewable with receipt on same signed contract', async () => {
    const f = fake(confirmation);
    f.selection.decision.state = 'receipt';
    f.selection.decision.messageExists = true;
    strict_1.default.match(await f.render(), /^[a-f0-9]{64}$/);
    strict_1.default.equal(f.attempts.length, 0);
});
(0, node_test_1.test)('no invitation when the first Z03 exists even before its receipt', async () => {
    const f = fake(signature);
    f.selection.decision.messageExists = true;
    strict_1.default.equal(await f.render(), '');
    strict_1.default.equal(f.calls.length, 0);
});
(0, node_test_1.test)('receipt without a message cannot identify the confirmed subject', async () => {
    const f = fake(confirmation);
    f.selection.decision.state = 'receipt';
    strict_1.default.equal(await f.render(), '');
    strict_1.default.equal(f.calls.length, 0);
});
(0, node_test_1.test)('a single subject has the same two references at all three read stages', async () => {
    const draft = (0, read_fixture_1.sample)();
    const draftHtml = await draft.run();
    const refs = (html) => html.match(/…[0-9a-f]{8}/g)?.slice(0, 2);
    strict_1.default.deepEqual(refs(draftHtml), ['…00000103', '…00000104']);
    for (const kind of [signature, confirmation]) {
        const f = fake(kind);
        strict_1.default.deepEqual(f.selection.references, draft.facts.references);
        strict_1.default.deepEqual(draft.calls, [{ c: company, b: binding, u: customer, k: contract }]);
        const displayed = await f.render(html => strict_1.default.deepEqual(refs(html), refs(draftHtml)));
        strict_1.default.equal(displayed.length, 64);
        strict_1.default.equal(f.attempts.length, 0);
    }
});
