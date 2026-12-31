"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReadOnlyFirstSupply = ReadOnlyFirstSupply;
const jsx_runtime_1 = require("react/jsx-runtime");
require("server-only");
const identity_1 = require("./identity");
const node_util_1 = require("node:util");
const zod_1 = require("zod");
const FirstSupplyReview_1 = require("./FirstSupplyReview");
const uuid = zod_1.z.string().uuid();
const status = zod_1.z.object({
    companyId: uuid, allowed: zod_1.z.literal(false), pending: zod_1.z.literal(false), bindingId: uuid,
    choice: zod_1.z.object({ bindingId: uuid, version: uuid, enabled: zod_1.z.boolean() }).strict(),
}).strict();
const draft = zod_1.z.object({
    selected: zod_1.z.literal(true), unique: zod_1.z.literal(true), company: uuid, customer: uuid, contract: uuid,
    customerReference: zod_1.z.string().regex(/^customer_[0-9a-f]{32}$/),
    contractReference: zod_1.z.string().regex(/^contract_[0-9a-f]{32}$/),
    calculation: zod_1.z.object({ source: zod_1.z.literal('internal_offer_switch'), startsAt: zod_1.z.string().date(),
        calculatedEarliest: zod_1.z.string().date(), expectedStart: zod_1.z.string().date() }).strict().optional(),
    consumption: zod_1.z.literal(true), unsigned: zod_1.z.literal(true), versionsBound: zod_1.z.literal(true),
    identityConfirmed: zod_1.z.literal(true), disputeClear: zod_1.z.literal(true),
    network: zod_1.z.string(), edielId: zod_1.z.string(), facilitySuffix: zod_1.z.string().regex(/^[0-9]{4}$/),
    startMode: zod_1.z.enum(['specific_date', 'earliest_possible']), requestedStart: zod_1.z.string().nullable(),
}).strict();
const current = zod_1.z.object({
    actor: uuid, company: uuid, selectedCompany: uuid, binding: uuid, release: uuid, choiceVersion: uuid,
    active: zod_1.z.literal(true), strictOwner: zod_1.z.literal(true), canWrite: zod_1.z.literal(true),
    authenticated: zod_1.z.literal(true), live: zod_1.z.literal(true), readinessChecked: zod_1.z.literal(true),
    approved: zod_1.z.literal(false), hasEarlierZ03: zod_1.z.literal(false), companyName: zod_1.z.string(),
    paused: zod_1.z.boolean(), draft, references: identity_1.references,
}).strict();
const unavailable = () => (0, jsx_runtime_1.jsx)("p", { role: "alert", children: "V\u00E4lj ett osignerat utkast p\u00E5 r\u00E4tt kundkort. Kontrollera bolag och \u00E4garuppdrag om underlaget inte kan visas." });
async function ReadOnlyFirstSupply({ pageCompany, ownerStatus, reader }) {
    const valid = status.safeParse(ownerStatus);
    if (!valid.success || valid.data.companyId !== pageCompany ||
        valid.data.bindingId !== valid.data.choice.bindingId)
        return unavailable();
    try {
        const session = await reader.current();
        if (!session)
            return unavailable();
        const parsed = current.safeParse(session.facts);
        if (!parsed.success)
            return unavailable();
        const s = parsed.data, d = s.draft, v = valid.data;
        if (s.company !== pageCompany || s.selectedCompany !== pageCompany || d.company !== pageCompany ||
            s.binding !== v.bindingId || s.choiceVersion !== v.choice.version)
            return unavailable();
        const expected = { actor: s.actor, company: s.company, binding: s.binding, release: s.release, customer: d.customer, contract: d.contract };
        if (!(0, identity_1.sameSubject)(s.references, { ...expected, snapshot: s.release }) ||
            d.customerReference !== s.references.customerReference || d.contractReference !== s.references.contractReference)
            return unavailable();
        const summary = { company: s.companyName, network: d.network, edielId: d.edielId,
            ...(0, identity_1.ends)(s.references),
            facility: d.facilitySuffix, mode: d.startMode, requestedStart: d.requestedStart,
            automatic: v.choice.enabled, paused: s.paused };
        const computed = d.calculation;
        if (computed && (d.startMode !== 'earliest_possible' || d.requestedStart !== computed.startsAt ||
            computed.calculatedEarliest !== computed.startsAt || computed.expectedStart !== computed.startsAt))
            return unavailable();
        const result = await (0, FirstSupplyReview_1.FirstSupplyReview)({ expected, source: {
                authorize: async () => ({ ...expected, active: s.active, operator: s.strictOwner, approved: s.approved,
                    selectedCompany: s.selectedCompany, pageCompany, disputeClear: d.disputeClear,
                    canWrite: s.canWrite, hasEarlierZ03: s.hasEarlierZ03 }),
                review: async (key) => {
                    const packet = await session.beforeSignature({ c: key.company, b: key.binding, u: key.customer, k: key.contract });
                    if (!packet || typeof packet !== 'object' || !('summary' in packet) ||
                        !(0, node_util_1.isDeepStrictEqual)(packet.summary, summary))
                        return null;
                    // The stored date is the computed outcome, never the customer's chosen date.
                    // Compare the unchanged SQL packet first. Only the read-only display is adapted.
                    return computed ? { ...packet, summary: { ...summary, requestedStart: null } } : packet;
                },
                // view922 expects a confirm port. Read mode has no action or grant.
                confirm: async () => false,
            } });
        if (computed && result.type === 'section')
            return (0, jsx_runtime_1.jsxs)("div", { children: [result, (0, jsx_runtime_1.jsxs)("p", { children: ["Ber\u00E4knad tidigaste start \u00E4r ", computed.startsAt, ". Kunden har valt s\u00E5 snart som m\u00F6jligt."] })] });
        return result;
    }
    catch {
        return unavailable();
    }
}
