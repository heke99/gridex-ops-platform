"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OwnerPreview = OwnerPreview;
const jsx_runtime_1 = require("react/jsx-runtime");
const zod_1 = require("zod");
// Server-rendered, read-only prototype. The session, current owner and both
// reviewed records must come from the server. No browser data is authoritative.
const uuid = zod_1.z.string().uuid();
const digest = zod_1.z.string().regex(/^[0-9a-f]{64}$/);
// Registry names only. Accept short company numbers but never identifiers,
// including personal numbers split by spaces, dashes or punctuation.
const label = zod_1.z.string().trim().min(1).max(90)
    .regex(/^[\p{L}\p{M}0-9 .&'-]+$/u).regex(/\p{L}/u)
    .refine(text => text.replace(/[^0-9]/g, '').length <= 4);
const number = zod_1.z.string().regex(/^[A-Z]{1,6}-[0-9]{1,8}$/);
const authority = zod_1.z.object({
    actorId: uuid, companyId: uuid, bindingId: uuid, releaseId: uuid,
}).strict();
const session = zod_1.z.object({
    actorId: uuid, selectedCompanyId: uuid, pageCompanyId: uuid, releaseId: uuid,
    authenticated: zod_1.z.literal(true), companyAccess: zod_1.z.literal(true),
    activeProduction: zod_1.z.literal(true), selectionConfirmed: zod_1.z.literal(true),
    owner: authority.extend({ current: zod_1.z.literal(true), mode: zod_1.z.literal('strict') }),
}).strict();
const scope = authority.extend({ customerId: uuid, contractId: uuid, siteId: uuid, gridOwnerActorId: uuid });
const subject = scope.extend({
    company: label, customerNo: number, contractNo: number, siteSuffix: zod_1.z.string().regex(/^\d{4}$/),
    gridOwner: label, current: zod_1.z.literal(true), contractHash: digest,
}).strict();
const record = scope.extend({
    contractHash: digest, current: zod_1.z.literal(true), oneMatch: zod_1.z.literal(true),
    outboundFrozen: zod_1.z.boolean(),
});
const address = zod_1.z.string().email().max(254);
const mail = record.extend({
    channel: zod_1.z.enum(['customer_email', 'manual_email']), purpose: zod_1.z.string(),
    id: uuid, address, verifiedContact: zod_1.z.literal(true),
    status: zod_1.z.enum(['queued', 'blocked_tenant_state']), attempts: zod_1.z.literal(0),
    otherWaiting: zod_1.z.number().int().nonnegative(), firstReceipt: zod_1.z.literal(false),
    reserved: zod_1.z.literal(false), uncertain: zod_1.z.literal(false),
    reviewed: zod_1.z.object({ address, id: uuid, bindingId: uuid, basis: digest, channel: zod_1.z.string(), purpose: zod_1.z.string() }).strict(),
    basis: digest,
}).strict();
const z03 = record.extend({
    purpose: zod_1.z.literal('first_production_prodat_z03'), mode: zod_1.z.literal('consumption'),
    signed: zod_1.z.literal(false), disputed: zod_1.z.literal(false), earlierMessages: zod_1.z.literal(0),
    allowed: zod_1.z.literal(false), pending: zod_1.z.literal(false), automation: zod_1.z.boolean(),
    sourceHash: digest, currentHash: digest,
}).strict();
const purposes = {
    customer_email: { 'contract.signature_requested': 'Inbjudan till signering', 'contract.confirmation_sent': 'Avtalsbekräftelse' },
    manual_email: { facility_identifier_lookup: 'Begäran om anläggnings-id', metering_values_request: 'Begäran om saknade mätvärden' },
};
function sameOwner(a, b) {
    return a.companyId === b.companyId && a.actorId === b.actorId && a.bindingId === b.bindingId && a.releaseId === b.releaseId;
}
function matches(row, selected) {
    return sameOwner(row, selected) && row.customerId === selected.customerId &&
        row.contractId === selected.contractId && row.contractHash === selected.contractHash &&
        row.siteId === selected.siteId && row.gridOwnerActorId === selected.gridOwnerActorId;
}
function Warning({ children }) {
    return (0, jsx_runtime_1.jsx)("p", { className: "hold", role: "alert", children: children });
}
function FirstMail({ data, selected }) {
    const validated = mail.safeParse(data);
    const stop = (0, jsx_runtime_1.jsx)(Warning, { children: "Mejlet \u00E4r sp\u00E4rrat h\u00E4r. Kontrollera k\u00F6posten, mottagaren och leveranskvittot. F\u00F6rs\u00F6k inte skicka igen om utfallet \u00E4r oklart." });
    if (!validated.success || !matches(validated.data, selected))
        return stop;
    const m = validated.data, proof = m.reviewed;
    const labels = purposes[m.channel];
    if (!Object.hasOwn(labels, m.purpose) || proof.channel !== m.channel || proof.purpose !== m.purpose ||
        proof.address !== m.address || proof.id !== m.id || proof.bindingId !== m.bindingId || proof.basis !== m.basis)
        return stop;
    const who = m.channel === 'customer_email' ? 'Kunden' : selected.gridOwner;
    return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsxs)("dl", { children: [(0, jsx_runtime_1.jsx)("dt", { children: "\u00C4ndam\u00E5l" }), (0, jsx_runtime_1.jsx)("dd", { children: labels[m.purpose] }), (0, jsx_runtime_1.jsx)("dt", { children: "Mottagare" }), (0, jsx_runtime_1.jsxs)("dd", { children: [who, (0, jsx_runtime_1.jsx)("br", {}), m.address] })] }), m.channel === 'customer_email' && m.purpose === 'contract.signature_requested' &&
                (0, jsx_runtime_1.jsx)("p", { children: "Kontrollera b\u00E5da besluten innan kunden f\u00E5r m\u00F6jlighet att signera. Ett mejl med signeringsl\u00E4nk kan n\u00E5 kunden direkt." }), m.status === 'queued' ? (0, jsx_runtime_1.jsx)(Warning, { children: "Mejlet ligger redan i k\u00F6n. Ett godk\u00E4nnande i den riktiga appen kan g\u00F6ra att det skickas direkt vid n\u00E4sta k\u00F6k\u00F6rning." })
                : (0, jsx_runtime_1.jsx)(Warning, { children: "Mejlet \u00E4r stoppat. En beh\u00F6rig person beh\u00F6ver kontrollera det p\u00E5 nytt innan just denna post kan startas om." }), m.outboundFrozen && (0, jsx_runtime_1.jsx)(Warning, { children: "Utskick \u00E4r pausade. Pausen m\u00E5ste hanteras separat." }), m.otherWaiting > 0 && (0, jsx_runtime_1.jsx)(Warning, { children: "Fler mejl av samma slag v\u00E4ntar. Kontrollera dem separat f\u00F6r att undvika dubbla utskick." }), (0, jsx_runtime_1.jsx)("p", { children: "Ett f\u00F6rsta ja skulle g\u00E4lla bara det h\u00E4r mejlet. Efter ett bekr\u00E4ftat transportkvitto kan nya mejl av samma slag i bolaget g\u00E5 vidare efter ordinarie kontroller." })] });
}
function FirstZ03({ data, selected }) {
    const validated = z03.safeParse(data);
    if (!validated.success || !matches(validated.data, selected) || validated.data.currentHash !== validated.data.sourceHash) {
        return (0, jsx_runtime_1.jsx)(Warning, { children: "Avvakta med signering. Kontrollera det osignerade avtalet, tidigare beslut, k\u00F6 och transportkvitto. G\u00F6r inget nytt f\u00F6rs\u00F6k vid oklar status." });
    }
    const z = validated.data;
    return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsxs)("dl", { children: [(0, jsx_runtime_1.jsx)("dt", { children: "\u00C4ndam\u00E5l" }), (0, jsx_runtime_1.jsx)("dd", { children: "Anm\u00E4l leveransstart" }), (0, jsx_runtime_1.jsx)("dt", { children: "N\u00E4t\u00E4gare" }), (0, jsx_runtime_1.jsx)("dd", { children: selected.gridOwner }), (0, jsx_runtime_1.jsx)("dt", { children: "Avtalsstatus" }), (0, jsx_runtime_1.jsx)("dd", { children: "Osignerat f\u00F6rbrukningsavtal" })] }), (0, jsx_runtime_1.jsx)("p", { children: "Ditt ja f\u00F6r just den h\u00E4r kunden och avtalet beh\u00F6vs f\u00F6re signering. Mejlet ger inget s\u00E5dant tillst\u00E5nd." }), z.outboundFrozen && (0, jsx_runtime_1.jsx)(Warning, { children: "Utskick \u00E4r pausade. Avvakta med signering." }), (0, jsx_runtime_1.jsx)("p", { children: z.automation
                    ? 'Automatiken är på. Z03 kan skickas när kunden har signerat och alla kontroller är klara.'
                    : 'Automatiken är av. Ordna manuell handläggning före signering.' }), (0, jsx_runtime_1.jsx)("p", { children: "\u00D6vriga kunder m\u00E5ste v\u00E4nta p\u00E5 transportkvittot f\u00F6r f\u00F6rsta Z03." })] });
}
function OwnerPreview({ access, selection, firstMail, firstZ03 }) {
    const checked = session.safeParse(access);
    const denied = (0, jsx_runtime_1.jsx)(Warning, { children: "\u00C4garens uppdrag f\u00F6r valt bolag och aktuell driftversion kunde inte bekr\u00E4ftas. Avvakta med kundstart." });
    if (!checked.success)
        return denied;
    const s = checked.data;
    if (s.actorId !== s.owner.actorId || s.selectedCompanyId !== s.pageCompanyId ||
        s.owner.companyId !== s.pageCompanyId || s.releaseId !== s.owner.releaseId)
        return denied;
    const reviewed = subject.safeParse(selection);
    if (!reviewed.success || !sameOwner(s.owner, reviewed.data))
        return denied;
    const selected = reviewed.data;
    return (0, jsx_runtime_1.jsxs)("section", { "aria-label": "\u00C4garens f\u00F6rsta beslut", children: [(0, jsx_runtime_1.jsx)("strong", { children: "F\u00F6rhandsvisning \u00B7 Inget sparas eller skickas h\u00E4r" }), (0, jsx_runtime_1.jsx)("h1", { children: selected.company }), (0, jsx_runtime_1.jsxs)("p", { children: ["Kund ", selected.customerNo, " \u00B7 Avtal ", selected.contractNo, " \u00B7 Anl\u00E4ggningen slutar p\u00E5 ", selected.siteSuffix] }), (0, jsx_runtime_1.jsx)("p", { children: "Ett ja till mejlet g\u00E4ller inte Z03. Ett ja till Z03 g\u00E4ller inte mejlet." }), (0, jsx_runtime_1.jsxs)("div", { className: "cards", children: [(0, jsx_runtime_1.jsxs)("article", { children: [(0, jsx_runtime_1.jsx)("h2", { children: "F\u00F6rsta mejlet" }), (0, jsx_runtime_1.jsx)(FirstMail, { data: firstMail, selected: selected })] }), (0, jsx_runtime_1.jsxs)("article", { children: [(0, jsx_runtime_1.jsx)("h2", { children: "F\u00F6rsta Z03" }), (0, jsx_runtime_1.jsx)(FirstZ03, { data: firstZ03, selected: selected })] })] }), (0, jsx_runtime_1.jsx)("p", { children: "Den h\u00E4r \u00F6versikten ger ingen beh\u00F6righet och \u00E4ndrar inga k\u00F6er eller inst\u00E4llningar." })] });
}
