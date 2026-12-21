import { EDIEL_BATCH4_CERTIFICATION_CASES, type EdielCertificationCase } from "./testCaseRuleRegistry";
import {
  activeRulebookRules,
  processGroupForMessage,
} from "@/lib/ediel/rulebook/rulebook";

export type RulebookTestCase = {
  testCaseCode: string;
  suite: string;
  title: string;
  role: string;
  family: string;
  code: string;
  subtype: string | null;
  processGroup: string;
  expectedContrl: string;
  expectedAperak: string;
  expectedUtiltsErr: string;
  mandatory: boolean;
};

const ESCO_PRODAT: RulebookTestCase[] = [
  ["E3", "PRODAT Z13V", "Z13", "V"],
  ["E4", "PRODAT Z13VH", "Z13", "VH"],
  ["E5", "PRODAT Z14V", "Z14", "V"],
  ["E6", "PRODAT Z14N", "Z14", "N"],
  ["E7", "PRODAT Z15V", "Z15", "V"],
  ["E8", "PRODAT Z18V", "Z18", "V"],
].map(([code, title, messageCode, subtype]) => ({
  testCaseCode: code,
  suite: "AGT_PRODAT_ESCO",
  title,
  role: "energy_service_company",
  family: "PRODAT",
  code: messageCode,
  subtype,
  processGroup: processGroupForMessage("PRODAT", messageCode),
  expectedContrl: "positive",
  expectedAperak: "positive_or_negative_by_case",
  expectedUtiltsErr: "not_required",
  mandatory: true,
}));

const ESCO_UTILTS: RulebookTestCase[] = [
  {
    testCaseCode: "UE1",
    suite: "AGT_UTILTS_ESCO",
    title: "UTILTS E66-KVART",
    role: "energy_service_company",
    family: "UTILTS",
    code: "E66",
    subtype: "KVART",
    processGroup: "meter_values",
    expectedContrl: "positive",
    expectedAperak: "positive",
    expectedUtiltsErr: "not_required",
    mandatory: true,
  },
  {
    testCaseCode: "UE2",
    suite: "AGT_UTILTS_ESCO",
    title: "UTILTS E66-SCH",
    role: "energy_service_company",
    family: "UTILTS",
    code: "E66",
    subtype: "SCH",
    processGroup: "meter_values",
    expectedContrl: "positive",
    expectedAperak: "positive",
    expectedUtiltsErr: "not_required",
    mandatory: true,
  },
];

const TGT_ESCO: RulebookTestCase[] = [
  ["8.1.1", "Korrekt Z13V → Z14V", "PRODAT", "Z13", "V"],
  ["8.1.2", "Korrekt Z13V → Z14N", "PRODAT", "Z13", "V"],
  ["8.1.3", "Korrekt Z13VH → Z14VH", "PRODAT", "Z13", "VH"],
  ["8.2.1", "Avvisad Z14V", "PRODAT", "Z14", "V"],
  ["9.1.1", "Z15V", "PRODAT", "Z15", "V"],
  ["9.1.2", "Z18V → Z15V", "PRODAT", "Z18", "V"],
  ["9.2.1", "Avvisad Z15V", "PRODAT", "Z15", "V"],
  ["U3.1.1", "Korrekt UTILTS E66-SCH", "UTILTS", "E66", "SCH"],
  ["U3.1.2", "Korrekt UTILTS E66-KVART", "UTILTS", "E66", "KVART"],
  [
    "U3.2.1",
    "Felaktig UTILTS E66 anvisningsfel kvart",
    "UTILTS",
    "E66",
    "KVART",
  ],
  [
    "U3.2.2",
    "Felaktig UTILTS E66 funktionsfel kvart",
    "UTILTS",
    "E66",
    "KVART",
  ],
].map(([testCaseCode, title, family, code, subtype]) => ({
  testCaseCode,
  suite: "LEGACY_TGT_ESCO_REGRESSION",
  title,
  role: "energy_service_company",
  family,
  code,
  subtype,
  processGroup: processGroupForMessage(family, code),
  expectedContrl: "by_case",
  expectedAperak: "by_case",
  expectedUtiltsErr: String(testCaseCode).includes("U3.2.2")
    ? "required"
    : "not_required",
  mandatory: false,
}));

// Project the existing certification rules into the supplier run format. The
// registry's historic approval flags never authorize a run or a transmission.
function supplierRun(rule: EdielCertificationCase) {
  const { testCaseCode, messageFamily, messageCode, variant, expectedBusinessResponseFamily: response } = rule;
  const outbound = rule.direction === "actor_to_portal";
  const err = response === "UTILTS_ERR";
  if (rule.role !== "supplier" || rule.expectedBusinessOutcome !== "negative" ||
      outbound !== (response === "INCOMING_APERAK") || err !== (messageFamily === "UTILTS")) {
    throw new Error("agt_supplier_case_identity_mismatch");
  }
  const approvalVersion = "2026A";
  // L7 is the G variant in this edition, not the unversioned Z09 family.
  const l7 = testCaseCode === "L7";
  const display = variant ? `${messageCode} ${variant}` : messageCode;
  const step = (stepNo: number, sent: boolean, family: string, code: string, title: string) => ({
    stepNo, actor: sent ? "actor" : "portal", direction: sent ? "outbound" : "inbound", family, code, title,
  });
  const expectedSteps = [
    step(1, outbound, messageFamily, messageCode, outbound
      ? `Leverantören skickar ${l7 ? "Z09F/Z09G" : display}` : `Edielportalen skickar ${display}`),
    step(2, !outbound, "CONTRL", "CONTRL", outbound
      ? "Edielportalen skickar positiv CONTRL om begärd" : "Positiv CONTRL till Edielportalen"),
    err ? step(3, true, "UTILTS_ERR", "UTILTS_ERR", "Negativ UTILTS/UTILTS_ERR till Edielportalen")
      : step(3, !outbound, "APERAK", "APERAK", outbound
        ? "Edielportalen skickar negativ APERAK" : "Negativ APERAK till Edielportalen"),
  ];
  if (err) expectedSteps.push(step(4, false, "APERAK", "APERAK", "Edielportalen skickar APERAK på negativ UTILTS"));
  return {
    testCaseCode, approvalVersion, roleCode: rule.role, suite: messageFamily, messageFamily, messageCode,
    messageVariant: l7 ? `${approvalVersion} G` : variant,
    title: `${messageFamily} ${testCaseCode} · ${display}`,
    expectedSteps, expectedContrl: rule.expectedContrl,
    expectedAperak: err ? "not_expected" : rule.expectedBusinessOutcome,
    expectedUtiltsErr: err ? rule.expectedBusinessOutcome : "not_expected",
  };
}

function supplierRuns() {
  return EDIEL_BATCH4_CERTIFICATION_CASES.filter(rule => rule.role === "supplier").map(supplierRun);
}

export function findSupplierAgtRun(testCaseCode: string) {
  const code = String(testCaseCode ?? "").trim().toUpperCase();
  return supplierRuns().find(run => run.testCaseCode === code) ?? null;
}

export function listRulebookTestCases(): RulebookTestCase[] {
  const supplierCases: RulebookTestCase[] = supplierRuns().map(
    ({ testCaseCode, suite, title, roleCode, messageFamily, messageCode, messageVariant,
       expectedContrl, expectedAperak, expectedUtiltsErr }) => ({
      testCaseCode, suite: `AGT_${suite}_SUPPLIER`, title, role: roleCode,
      family: messageFamily, code: messageCode, subtype: messageVariant,
      processGroup: processGroupForMessage(messageFamily, messageCode),
      expectedContrl, expectedAperak, expectedUtiltsErr, mandatory: true,
    }),
  );

  const ruleCases = activeRulebookRules().map((rule) => ({
    testCaseCode: `RULE-${rule.family}-${rule.code}`,
    suite: "RULEBOOK_REGRESSION",
    title: `${rule.family} ${rule.code} regelkontroll`,
    role: "platform",
    family: String(rule.family),
    code: rule.code,
    subtype: null,
    processGroup: rule.processGroup,
    expectedContrl: rule.requiresContrl ? "required" : "not_required",
    expectedAperak: rule.requiresAperak ? "required" : "not_required",
    expectedUtiltsErr: rule.requiresUtiltsErr ? "conditional" : "not_required",
    mandatory: true,
  }));

  return [
    ...supplierCases,
    ...ESCO_PRODAT,
    ...ESCO_UTILTS,
    ...TGT_ESCO,
    ...ruleCases,
  ];
}

export function findRulebookTestCase(
  testCaseCode: string | null | undefined,
): RulebookTestCase | null {
  const normalized = String(testCaseCode ?? "")
    .trim()
    .toUpperCase();
  return (
    listRulebookTestCases().find(
      (testCase) => testCase.testCaseCode.toUpperCase() === normalized,
    ) ?? null
  );
}
