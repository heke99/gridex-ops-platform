"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.confirmFirstContractMail = confirmFirstContractMail;
exports.FirstContractMail = FirstContractMail;
const jsx_runtime_1 = require("react/jsx-runtime");
require("server-only");
const identity_1 = require("./identity");
const node_crypto_1 = require("node:crypto");
const zod_1 = require("zod");
// Server component for one selected row. No form data selects a row or purpose.
const invitation = 'contract.signature_requested';
const confirmation = 'contract.confirmation_sent';
const purpose = zod_1.z.enum([invitation, confirmation]);
const id = zod_1.z.string().uuid().regex(/^[0-9a-f-]{36}$/);
const digest = zod_1.z.string().regex(/^[0-9a-f]{64}$/);
const company = zod_1.z.string().min(1).max(90).regex(/^[\p{L}\p{M}0-9 .&'()-]+$/u)
    .regex(/\p{L}/u).refine(label => label.replace(/[^0-9]/g, '').length <= 4);
const address = zod_1.z.string().email().max(254).regex(/^[^\s<>,;]+$/);
const ownerSession = zod_1.z.object({
    references: identity_1.references, decision: identity_1.decision,
    actor: id, company: id, binding: id, snapshot: id, customer: id, contract: id, request: id, outbox: id, purpose,
    site: id, gridOwnerActor: id, expectedAddress: address, expectedBasis: digest,
    selectedCompany: id, pageCompany: id, companyName: company, active: zod_1.z.literal(true), strictOwner: zod_1.z.literal(true),
    authenticated: zod_1.z.literal(true), canWrite: zod_1.z.literal(true), frozen: zod_1.z.literal(false), unique: zod_1.z.literal(true),
    reviewedContract: zod_1.z.literal(true), verifiedContact: zod_1.z.literal(true), uncertain: zod_1.z.literal(false),
    priorReceipt: zod_1.z.literal(false), reserved: zod_1.z.literal(false), attempts: zod_1.z.literal(0),
    status: zod_1.z.enum(['queued', 'blocked_tenant_state']), otherWaiting: zod_1.z.number().int().nonnegative().safe()
}).strict();
const reviewed = zod_1.z.object({
    id, bindingId: id, channel: zod_1.z.literal('customer_email'), purpose, basis: digest,
    address
}).strict();
const packet = zod_1.z.union([
    zod_1.z.object({ reviewed, signatureBasis: digest, contractHash: digest }).strict(),
    zod_1.z.object({ reviewed, confirmationBasis: digest }).strict()
]);
const ack = zod_1.z.object({ companyId: id, bindingId: id, id, purpose, saved: zod_1.z.literal(true) }).strict();
const readName = 'gridex_review_first_contract_mail_v1';
const decideName = 'gridex_confirm_first_contract_mail_v1';
async function prepare(source) {
    const session = await source.current();
    if (!session)
        return null;
    const parsed = ownerSession.safeParse(session.selection);
    if (!parsed.success)
        return null;
    const s = parsed.data;
    if (s.company !== s.selectedCompany || s.pageCompany !== s.company ||
        !(0, identity_1.sameSubject)(s.references, s) || !(0, identity_1.chosen)(s.references, s.decision, s.purpose === invitation))
        return null;
    const args = { p_company: s.company, p_binding: s.binding, p_snapshot: s.snapshot, p_customer: s.customer,
        p_contract: s.contract, p_request: s.request, p_id: s.outbox, p_purpose: s.purpose };
    const result = await session.rpc(readName, args);
    const checked = packet.safeParse(result.data);
    if (result.status !== 200 || result.error !== null || !checked.success)
        return null;
    const data = checked.data, row = data.reviewed;
    if (row.id !== s.outbox || row.bindingId !== s.binding || row.purpose !== s.purpose ||
        row.address !== s.expectedAddress || row.basis !== s.expectedBasis ||
        ('signatureBasis' in data) !== (s.purpose === invitation))
        return null;
    const evidence = 'signatureBasis' in data ? { p_proof: data.signatureBasis, p_contract_hash: data.contractHash }
        : { p_proof: data.confirmationBasis, p_contract_hash: null };
    const decision = { ...args, ...evidence, p_basis: row.basis, p_confirm: true };
    const seen = (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(['contract-mail-display/v2', s, decision, row.address])).digest('hex');
    return { session, s, decision, address: row.address, seen };
}
const field = (kind) => kind === invitation ? 'confirm_invitation' : 'confirm_receipt';
async function confirmFirstContractMail(source, seen, form) {
    if (!digest.safeParse(seen).success)
        return 'blocked';
    const entries = Array.from(form.entries()).filter(([k]) => !k.startsWith('$ACTION_'));
    if (entries.length !== 1 || entries[0][1] !== 'approve' ||
        ![field(invitation), field(confirmation)].includes(entries[0][0]))
        return 'blocked';
    try {
        const current = await prepare(source);
        if (!current || current.seen !== seen || field(current.s.purpose) !== entries[0][0])
            return 'blocked';
        // The RPC re-reads both proofs while holding the same locks as the decision.
        // It may only record a decision. A stopped row needs a separate explicit action.
        const response = await current.session.rpc(decideName, current.decision);
        const receipt = ack.safeParse(response.data);
        if (response.error !== null || response.status !== 200 || !receipt.success)
            return 'reload';
        const a = receipt.data, s = current.s;
        return a.companyId === s.company && a.bindingId === s.binding && a.id === s.outbox && a.purpose === s.purpose
            ? 'saved' : 'reload';
    }
    catch {
        // Unknown outcome. Do not retry the decision or claim a delivery.
        return 'reload';
    }
}
async function FirstContractMail({ source, action }) {
    const current = await prepare(source).catch(() => null);
    if (!current)
        return (0, jsx_runtime_1.jsx)("p", { role: "alert", children: "Det g\u00E5r inte att verifiera mejlet. Kontrollera bolag, avtal och \u00E4garuppdrag." });
    const { s, address, seen } = current;
    const link = s.purpose === invitation;
    return (0, jsx_runtime_1.jsxs)("section", { children: [(0, jsx_runtime_1.jsx)("h2", { children: link ? 'Första signeringslänken' : 'Första avtalsbekräftelsen' }), (0, jsx_runtime_1.jsxs)("dl", { children: [(0, jsx_runtime_1.jsx)("dt", { children: "Bolag" }), (0, jsx_runtime_1.jsx)("dd", { children: s.companyName }), (0, jsx_runtime_1.jsx)("dt", { children: "Mottagare" }), (0, jsx_runtime_1.jsx)("dd", { children: address }), (0, jsx_runtime_1.jsx)("dt", { children: "Kundreferens" }), (0, jsx_runtime_1.jsxs)("dd", { children: ["\u2026", (0, identity_1.ends)(s.references).customer] }), (0, jsx_runtime_1.jsx)("dt", { children: "Avtalsreferens" }), (0, jsx_runtime_1.jsxs)("dd", { children: ["\u2026", (0, identity_1.ends)(s.references).contract] }), (0, jsx_runtime_1.jsx)("dt", { children: "K\u00F6post" }), (0, jsx_runtime_1.jsxs)("dd", { children: ["\u2026", s.outbox.slice(-8)] })] }), (0, jsx_runtime_1.jsx)("p", { children: s.status === 'queued' ? 'Mejlet är köat och kan skickas när beslutet har sparats och övriga kontroller är klara.'
                    : 'Mejlet är stoppat. Efter beslutet behöver du återuppta just detta mejl separat.' }), (0, jsx_runtime_1.jsxs)("p", { children: ["Efter f\u00F6rsta leveranskvittot kan nya mejl av samma typ f\u00F6r bolaget g\u00E5 automatiskt. \u00D6vriga v\u00E4ntande mejl \u00E4r kvar i k\u00F6n (", s.otherWaiting, ")."] }), link && (0, jsx_runtime_1.jsx)("p", { children: "N\u00E4r kunden har signerat kan Z03 skickas direkt om du redan har godk\u00E4nt det och alla kontroller \u00E4r klara." }), (0, jsx_runtime_1.jsx)("p", { children: "Beslutet g\u00E4ller bara den h\u00E4r mejltypen. Z03 och \u00E5ngerinformation har egna kontroller." }), (0, jsx_runtime_1.jsxs)("form", { action: action.bind(null, seen), children: [(0, jsx_runtime_1.jsxs)("label", { children: [(0, jsx_runtime_1.jsx)("input", { type: "checkbox", name: field(s.purpose), value: "approve", required: true }), "Jag godk\u00E4nner ", link ? 'signeringslänken' : 'avtalsbekräftelsen', " till den visade mottagaren."] }), (0, jsx_runtime_1.jsx)("button", { type: "submit", children: "Spara mitt beslut" })] })] });
}
