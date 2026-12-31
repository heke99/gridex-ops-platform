"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.other = exports.contract = exports.customer = exports.release = exports.binding = exports.company = exports.actor = exports.summary = void 0;
exports.sample = sample;
const server_1 = require("react-dom/server");
const subject_fixture_1 = require("./subject.fixture");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const ReadOnlyFirstSupply_1 = require("./ReadOnlyFirstSupply");
exports.summary = JSON.parse((0, node_fs_1.readFileSync)('synthetic.json', 'utf8'));
const ids = Array.from({ length: 9 }, (_, i) => '12341071-0000-4000-8000-00000000000' + i);
const [actor, company, binding, release, customer, contract, choiceVersion, other] = ids;
exports.actor = actor;
exports.company = company;
exports.binding = binding;
exports.release = release;
exports.customer = customer;
exports.contract = contract;
exports.other = other;
const proof = 'a'.repeat(64);
function sample() {
    const { references } = (0, subject_fixture_1.synthetic)({ actor, company, binding, snapshot: release, customer, contract }, true);
    const draft = { selected: true, unique: true, company, customer, contract,
        customerReference: references.customerReference, contractReference: references.contractReference,
        consumption: true, unsigned: true, versionsBound: true, identityConfirmed: true, disputeClear: true,
        network: exports.summary.network, edielId: exports.summary.edielId, facilitySuffix: exports.summary.facility, startMode: exports.summary.mode, requestedStart: exports.summary.requestedStart };
    const facts = { references, actor, company, binding, release, choiceVersion, selectedCompany: company,
        active: true, strictOwner: true, canWrite: true, authenticated: true, live: true, readinessChecked: true,
        approved: false, hasEarlierZ03: false, companyName: exports.summary.company, paused: false, draft };
    const ownerStatus = { companyId: company, pending: false, allowed: false, bindingId: binding,
        choice: { bindingId: binding, version: choiceVersion, enabled: true } };
    const packet = { summary: { ...exports.summary }, proof };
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
