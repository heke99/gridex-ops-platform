"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readSummary = readSummary;
exports.decide = decide;
exports.FirstSupplyReview = FirstSupplyReview;
const jsx_runtime_1 = require("react/jsx-runtime");
const zod_1 = require("zod");
const digest = zod_1.z.string().regex(/^[0-9a-f]{64}$/);
const suffix = zod_1.z.string().regex(/^[0-9a-f]{8}$/);
const registered = zod_1.z.string().trim().min(1).max(90)
    .regex(/^[\p{L}\p{M}0-9 .&'()-]+$/u).regex(/\p{L}/u)
    .refine(text => text.replace(/[^0-9]/g, "").length <= 4);
const summary = zod_1.z.object({
    company: registered, network: registered, customer: suffix, contract: suffix,
    edielId: zod_1.z.string().regex(/^\d{5}$/).refine(id => !["91100", "91999"].includes(id)),
    facility: zod_1.z.string().regex(/^\d{4}$/),
    mode: zod_1.z.enum(["specific_date", "earliest_possible"]),
    requestedStart: zod_1.z.string().date().nullable(), automatic: zod_1.z.boolean(), paused: zod_1.z.boolean()
}).strict().refine(value => (value.mode === "specific_date") === (value.requestedStart !== null));
const packet = zod_1.z.object({ summary, proof: digest }).strict();
const scope = zod_1.z.object({
    actor: zod_1.z.string().uuid(), company: zod_1.z.string().uuid(), binding: zod_1.z.string().uuid(),
    release: zod_1.z.string().uuid(), customer: zod_1.z.string().uuid(), contract: zod_1.z.string().uuid()
}).strict();
const owner = scope.extend({
    active: zod_1.z.literal(true), operator: zod_1.z.literal(true), approved: zod_1.z.literal(false),
    selectedCompany: zod_1.z.string().uuid(), pageCompany: zod_1.z.string().uuid(),
    disputeClear: zod_1.z.literal(true), canWrite: zod_1.z.literal(true), hasEarlierZ03: zod_1.z.literal(false)
}).strict();
function permitted(current, expected) {
    const grant = owner.safeParse(current), key = scope.safeParse(expected);
    if (!grant.success || !key.success)
        return null;
    const s = grant.data;
    if (s.selectedCompany !== s.company || s.pageCompany !== s.company)
        return null;
    for (const k of Object.keys(key.data))
        if (key.data[k] !== s[k])
            return null;
    return key.data;
}
// Keep this scope and the digest in a server-bound action, never in search parameters.
async function readSummary(source, expected) {
    const key = permitted(await source.authorize(), expected);
    if (!key)
        return null;
    const checked = packet.safeParse(await source.review(key));
    return checked.success ? checked.data : null;
}
async function decide(source, expected, seen, form) {
    const selected = form.getAll("first_z03");
    if (selected.length !== 1 || selected[0] !== "approve" || !digest.safeParse(seen).success)
        return "blocked";
    for (const key of form.keys())
        if (key !== "first_z03" && !key.startsWith("$ACTION_"))
            return "blocked";
    try {
        const current = await readSummary(source, expected);
        if (!current || current.summary.paused || current.proof !== seen)
            return "blocked";
        return (await source.confirm(expected, seen, true)) === true ? "saved" : "blocked";
    }
    catch {
        // Outcome may be unknown. Never retry a write on the user's behalf.
        return "reload";
    }
}
async function FirstSupplyReview({ source, expected, action }) {
    const display = await readSummary(source, expected).catch(() => null);
    if (!display)
        return (0, jsx_runtime_1.jsx)("p", { role: "alert", children: "Det g\u00E5r inte att bekr\u00E4fta \u00E4garens uppdrag och avtalet. Kontrollera bolag och utkast f\u00F6re signering." });
    const v = display.summary;
    return (0, jsx_runtime_1.jsxs)("section", { "aria-labelledby": "first-supply", children: [(0, jsx_runtime_1.jsxs)("h2", { id: "first-supply", children: ["F\u00F6rsta Z03 f\u00F6r ", v.company] }), (0, jsx_runtime_1.jsx)("p", { children: "Kontrollera det osignerade avtalet mot kundkortet. H\u00E4r visas bara slutet av varje referens." }), (0, jsx_runtime_1.jsxs)("dl", { children: [(0, jsx_runtime_1.jsx)("dt", { children: "Kund" }), (0, jsx_runtime_1.jsxs)("dd", { children: ["\u2026", v.customer] }), (0, jsx_runtime_1.jsx)("dt", { children: "Avtalsutkast" }), (0, jsx_runtime_1.jsxs)("dd", { children: ["\u2026", v.contract] }), (0, jsx_runtime_1.jsx)("dt", { children: "Anl\u00E4ggnings-id" }), (0, jsx_runtime_1.jsxs)("dd", { children: ["\u2026", v.facility] }), (0, jsx_runtime_1.jsx)("dt", { children: "N\u00E4t\u00E4gare" }), (0, jsx_runtime_1.jsxs)("dd", { children: [v.network, " (", v.edielId, ")"] }), (0, jsx_runtime_1.jsx)("dt", { children: "\u00D6nskad start" }), (0, jsx_runtime_1.jsx)("dd", { children: v.requestedStart ?? "Så snart som möjligt" })] }), (0, jsx_runtime_1.jsx)("p", { children: v.automatic
                    ? "När kunden har signerat och alla kontroller är klara kan Z03 skickas automatiskt. Övriga kunder väntar på första transportkvittot."
                    : "Automatiken är av. Ordna manuell handläggning före signering." }), v.paused ? (0, jsx_runtime_1.jsx)("p", { role: "alert", children: "Utskick \u00E4r pausade. V\u00E4nta med godk\u00E4nnande och signering." })
                : action ? (0, jsx_runtime_1.jsxs)("form", { action: action.bind(null, expected, display.proof), children: [(0, jsx_runtime_1.jsxs)("label", { children: [(0, jsx_runtime_1.jsx)("input", { type: "checkbox", name: "first_z03", value: "approve", required: true }), " Jag godk\u00E4nner f\u00F6rsta Z03 f\u00F6r just den h\u00E4r kunden och avtalet."] }), (0, jsx_runtime_1.jsx)("p", { children: "Det h\u00E4r beslutet skickar inget. Signeringsmejlet har ett eget godk\u00E4nnande." }), (0, jsx_runtime_1.jsx)("button", { type: "submit", children: "Godk\u00E4nn f\u00F6rsta Z03" })] })
                    : (0, jsx_runtime_1.jsx)("p", { children: "F\u00F6rhandsvisning. Inget kan sparas eller skickas h\u00E4r." })] });
}
