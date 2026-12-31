"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decision = exports.references = void 0;
exports.sameSubject = sameSubject;
exports.chosen = chosen;
exports.ends = ends;
require("server-only");
const zod_1 = require("zod");
// Server-only, tenant-scoped result. Obtain all matches or fail on truncation.
// "references" are never UUIDs and the public suffixes never identify records.
const id = zod_1.z.string().uuid().regex(/^[0-9a-f-]{36}$/);
const digest = zod_1.z.string().regex(/^[0-9a-f]{64}$/);
const scope = zod_1.z.object({
    actor: id, company: id, binding: id, snapshot: id, customer: id, contract: id,
    sourceHash: digest, versionHash: digest,
}).strict();
exports.references = scope.extend({
    customerReference: zod_1.z.string().regex(/^customer_[0-9a-f]{32}$/),
    contractReference: zod_1.z.string().regex(/^contract_[0-9a-f]{32}$/),
    customerSuffixMatches: zod_1.z.literal(1), contractSuffixMatches: zod_1.z.literal(1),
    uniqueRow: zod_1.z.literal(true),
}).strict();
exports.decision = scope.extend({
    customerReference: exports.references.shape.customerReference,
    contractReference: exports.references.shape.contractReference,
    approved: zod_1.z.literal(true), state: zod_1.z.enum(['pending', 'receipt']), signed: zod_1.z.boolean(), messageExists: zod_1.z.boolean(),
}).strict();
function sameSubject(a, b) {
    return a.company === b.company && a.actor === b.actor && a.binding === b.binding &&
        a.snapshot === b.snapshot && a.customer === b.customer && a.contract === b.contract;
}
function chosen(a, b, invite) {
    return sameSubject(a, b) && a.customerReference === b.customerReference &&
        a.contractReference === b.contractReference && a.sourceHash === b.sourceHash && a.versionHash === b.versionHash &&
        (invite ? !b.signed && b.state === 'pending' && !b.messageExists : b.signed && (b.state === 'pending' || b.messageExists));
}
function ends(a) {
    return { customer: a.customerReference.slice(-8), contract: a.contractReference.slice(-8) };
}
