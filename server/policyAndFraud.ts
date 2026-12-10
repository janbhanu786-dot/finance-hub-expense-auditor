import {
  COMPANY_POLICY_JSON,
  EMPLOYEE_HISTORICAL_MEAL_AMOUNTS,
  HISTORICAL_DEPARTMENT_TOTAL_CLAIMS,
  HISTORICAL_VIOLATION_RECORDS,
} from "../src/data/policyAndSamples.ts";
import type {
  AuditDecision,
  AuditLogEntry,
  AuditTraceStep,
  AuditedClaimResult,
  BatchAuditResponse,
  Department,
  DepartmentPatternInsight,
  DeterministicSignals,
  ExpenseClaim,
  PolicyTestCaseResult,
  ViolatedClause,
} from "../src/types/audit.ts";
import { appendAuditLogs } from "./auditLogStore.ts";

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function getDayOfWeekInfo(dateStr: string): {
  dayOfWeek: string;
  isWeekend: boolean;
} {
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return { dayOfWeek: "Unknown", isWeekend: false };
  }
  const dayIndex = parsed.getUTCDay();
  return {
    dayOfWeek: WEEKDAYS[dayIndex] ?? "Unknown",
    isWeekend: dayIndex === 0 || dayIndex === 6,
  };
}

// Normalize merchant name for fuzzy grouping ("Spice Garden Restro", "Spice Garden Pvt Ltd" -> "spice garden")
export function normalizeMerchantFuzzy(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(pvt|ltd|private|limited|restro|restaurant|india|inc|llc)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.split(" ").filter(Boolean));
  const setB = new Set(b.split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function merchantsMatchFuzzy(nameA: string, nameB: string): boolean {
  const normA = normalizeMerchantFuzzy(nameA);
  const normB = normalizeMerchantFuzzy(nameB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.includes(normB) || normB.includes(normA)) return true;
  return tokenJaccardSimilarity(normA, normB) >= 0.65;
}

function parseClaimTimestampMs(claim: ExpenseClaim): number | null {
  const timePart =
    claim.expenseTime && /^\d{2}:\d{2}$/.test(claim.expenseTime)
      ? claim.expenseTime
      : "12:00";
  const ms = Date.parse(`${claim.expenseDate}T${timePart}:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

export function detectReceiptIssue(claim: ExpenseClaim): string | null {
  if (
    !claim.expenseDate ||
    Number.isNaN(Date.parse(`${claim.expenseDate}T12:00:00Z`))
  ) {
    return "Expense date is missing or invalid.";
  }
  if (
    typeof claim.amount !== "number" ||
    !Number.isFinite(claim.amount) ||
    claim.amount <= 0
  ) {
    return "Claim amount must be greater than ₹0.";
  }
  const text = (claim.receiptText || "").trim();
  const hasAttachment = Boolean(claim.attachedFile?.base64Data);
  const hasExtracted = Boolean(claim.extractedReceipt?.total);

  if (!hasAttachment && !hasExtracted && text.length < 15) {
    return "Receipt is missing or incomplete. Please upload a readable document.";
  }
  if (
    /unreadable|faded print|\?\?\?|corrupted|\[OCR_CORRUPTED/i.test(text)
  ) {
    return "Receipt could not be processed clearly (faded or corrupted scan).";
  }
  return null;
}

export function extractTotalFromReceiptText(text: string): number | null {
  const match = text.match(
    /(?:total\s*(?:paid|fare|amount)?\s*[:\-]?\s*(?:₹|rs\.?|inr|\$)?\s*)([\d,]+(?:\.\d{1,2})?)/i
  );
  if (!match?.[1]) return null;
  const num = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function computeAmountMismatch(claim: ExpenseClaim): string | null {
  const extractedTotal =
    claim.extractedReceipt?.total ?? extractTotalFromReceiptText(claim.receiptText);
  if (extractedTotal === null) return null;
  const diff = Math.abs(claim.amount - extractedTotal);
  if (diff > 1) {
    return `Claimed ₹${claim.amount.toLocaleString("en-IN")} does not match receipt total ₹${extractedTotal.toLocaleString("en-IN")}.`;
  }
  return null;
}

export function computeEmployeeAnomaly(claim: ExpenseClaim): {
  note: string | null;
  zScore: number | null;
} {
  const isFoodLike = /food|meal|dinner|lunch/i.test(claim.merchantCategory);
  if (!isFoodLike) return { note: null, zScore: null };

  const history = EMPLOYEE_HISTORICAL_MEAL_AMOUNTS[claim.employeeId];
  if (!history || history.length < 3) return { note: null, zScore: null };

  const mean = history.reduce((s, v) => s + v, 0) / history.length;
  const variance =
    history.reduce((s, v) => s + (v - mean) ** 2, 0) / history.length;
  const std = Math.max(100, Math.sqrt(variance));
  const zScore = Number(((claim.amount - mean) / std).toFixed(2));

  if (zScore >= 2.5 && claim.amount > mean * 2) {
    return {
      zScore,
      note: `Unusual spend pattern (Z-score ${zScore}): ₹${claim.amount.toLocaleString("en-IN")} vs historical ₹${Math.round(mean).toLocaleString("en-IN")} meal average. Flagged for review.`,
    };
  }
  return { note: null, zScore };
}

export function computeCategoryLimit(claim: ExpenseClaim): {
  eligible: number;
  excess: number;
  limitApplied: number | null;
} {
  const cat = claim.merchantCategory.toLowerCase();
  let limit: number | null = null;
  if (cat.includes("food") || cat === "solo meal") {
    limit = COMPANY_POLICY_JSON.food.daily_limit;
  } else if (cat.includes("hotel") || cat.includes("lodging")) {
    limit = COMPANY_POLICY_JSON.hotel.daily_limit;
  } else if (cat.includes("taxi") || cat.includes("cab") || cat.includes("transit")) {
    limit = COMPANY_POLICY_JSON.taxi.daily_limit;
  }

  if (limit === null) {
    return { eligible: claim.amount, excess: 0, limitApplied: null };
  }
  const eligible = Math.min(claim.amount, limit);
  const excess = Math.max(0, claim.amount - limit);
  return { eligible, excess, limitApplied: limit };
}

export function buildDeterministicSignals(
  claims: ExpenseClaim[]
): Map<string, DeterministicSignals> {
  const map = new Map<string, DeterministicSignals>();
  const splitThreshold = COMPANY_POLICY_JSON.split_billing_threshold;

  for (const claim of claims) {
    const { dayOfWeek, isWeekend } = getDayOfWeekInfo(claim.expenseDate);
    const receiptIssue = detectReceiptIssue(claim);
    const amountMismatchNote = computeAmountMismatch(claim);
    const anomaly = computeEmployeeAnomaly(claim);
    const { eligible, excess } = computeCategoryLimit(claim);

    const splitCandidates: string[] = [];
    const duplicateCandidates: string[] = [];

    const t1 = parseClaimTimestampMs(claim);
    const textNorm1 = (claim.receiptText || "").trim().toLowerCase();

    for (const other of claims) {
      if (other.id === claim.id) continue;
      if (other.employeeId !== claim.employeeId) continue;

      const t2 = parseClaimTimestampMs(other);
      const sameDayOr24h =
        t1 !== null && t2 !== null
          ? Math.abs(t1 - t2) <= 24 * 60 * 60 * 1000
          : claim.expenseDate === other.expenseDate;
      const sameMerchant = merchantsMatchFuzzy(
        claim.merchantName,
        other.merchantName
      );

      // Duplicate detection: identical date, amount, and merchant or receipt text
      const sameAmount = Math.abs(claim.amount - other.amount) < 0.01;
      const textNorm2 = (other.receiptText || "").trim().toLowerCase();
      const identicalReceipt =
        textNorm1.length > 15 && textNorm1 === textNorm2;

      if (
        (sameMerchant && claim.expenseDate === other.expenseDate && sameAmount && sameDayOr24h && Math.abs((t1 ?? 0) - (t2 ?? 0)) <= 60 * 60 * 1000) ||
        identicalReceipt
      ) {
        duplicateCandidates.push(
          `${other.id} (${other.merchantName}, ₹${other.amount.toLocaleString("en-IN")})`
        );
        continue;
      }

      // Split billing detection: consecutive bills near threshold at fuzzy-matched merchant
      if (sameDayOr24h && sameMerchant) {
        const bothUnderLimit =
          claim.amount >= splitThreshold * 0.75 &&
          claim.amount < splitThreshold &&
          other.amount >= splitThreshold * 0.75 &&
          other.amount < splitThreshold;
        if (bothUnderLimit || claim.amount + other.amount >= splitThreshold) {
          splitCandidates.push(
            `${other.id} (₹${other.amount.toLocaleString("en-IN")} at ${other.merchantName})`
          );
        }
      }
    }

    map.set(claim.id, {
      dayOfWeek,
      isWeekend,
      splitBillingCandidateWith: splitCandidates,
      duplicateCandidateWith: duplicateCandidates,
      amountMismatchNote,
      anomalyNote: anomaly.note,
      anomalyZScore: anomaly.zScore,
      receiptIssue,
      ruleEligibleAmount: eligible,
      ruleExcessAmount: excess,
    });
  }

  return map;
}

// Deterministic 10-Case Automated Verification Suite
function evaluateClaimDeterministically(
  claim: ExpenseClaim,
  allClaims: ExpenseClaim[]
): { decision: AuditDecision; approved: number; reason: string } {
  const signals = buildDeterministicSignals(allClaims).get(claim.id)!;
  const textLower = `${claim.merchantCategory} ${claim.receiptText}`.toLowerCase();

  if (signals.receiptIssue) {
    return {
      decision: "Flagged for Clarification",
      approved: 0,
      reason: signals.receiptIssue,
    };
  }
  if (signals.amountMismatchNote) {
    return {
      decision: "Flagged for Clarification",
      approved: 0,
      reason: signals.amountMismatchNote,
    };
  }
  if (/\b(alcohol|beer|wine|whisky|vodka|cocktail|bar tab|draught)\b/i.test(textLower)) {
    return {
      decision: "Rejected",
      approved: 0,
      reason: "Alcohol purchases are prohibited under Policy 4.2.",
    };
  }
  if (signals.duplicateCandidateWith.length > 0) {
    return {
      decision: "Flagged for Clarification",
      approved: 0,
      reason: "Duplicate receipt pattern detected under Policy 5.3.",
    };
  }
  if (signals.splitBillingCandidateWith.length > 0) {
    return {
      decision: "Flagged for Clarification",
      approved: 0,
      reason: "Possible split billing below ₹5,000 limit under Policy 5.3.",
    };
  }
  if (signals.isWeekend && !claim.preApprovalId) {
    return {
      decision: "Flagged for Clarification",
      approved: 0,
      reason: "Weekend expense requires manager approval under Policy 3.1.",
    };
  }
  if (signals.ruleExcessAmount > 0) {
    return {
      decision: "Auto-Approved",
      approved: signals.ruleEligibleAmount,
      reason: `Within category cap ₹${signals.ruleEligibleAmount}; excess ₹${signals.ruleExcessAmount} rejected under Policy 2.1.`,
    };
  }
  return {
    decision: "Auto-Approved",
    approved: claim.amount,
    reason: "Compliant with all company expense policies.",
  };
}

export function runDeterministicTestSuite(): PolicyTestCaseResult[] {
  const cases: Array<{
    id: string;
    name: string;
    claims: ExpenseClaim[];
    targetId: string;
    expectedDecision: AuditDecision;
    expectedApproved: number;
  }> = [
    {
      id: "TC-01",
      name: "Valid taxi bill ₹500",
      targetId: "T-1",
      expectedDecision: "Auto-Approved",
      expectedApproved: 500,
      claims: [
        {
          id: "T-1",
          employeeId: "E-1",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Sales",
          expenseDate: "2026-12-01",
          merchantName: "Uber",
          merchantCategory: "Taxi",
          amount: 500,
          currency: "INR",
          businessPurpose: "Client visit",
          receiptText: "UBER RECEIPT\nDate: 2026-12-01\nTotal: ₹500",
        },
      ],
    },
    {
      id: "TC-02",
      name: "Valid food bill ₹800",
      targetId: "T-2",
      expectedDecision: "Auto-Approved",
      expectedApproved: 800,
      claims: [
        {
          id: "T-2",
          employeeId: "E-2",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Engineering",
          expenseDate: "2026-12-01",
          merchantName: "MTR",
          merchantCategory: "Food",
          amount: 800,
          currency: "INR",
          businessPurpose: "Lunch",
          receiptText: "MTR RESTAURANT\nDate: 2026-12-01\nTotal: ₹800",
        },
      ],
    },
    {
      id: "TC-03",
      name: "Food bill ₹1,500 (₹1,000 cap)",
      targetId: "T-3",
      expectedDecision: "Auto-Approved",
      expectedApproved: 1000,
      claims: [
        {
          id: "T-3",
          employeeId: "E-3",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Marketing",
          expenseDate: "2026-12-02",
          merchantName: "Punjab Grill",
          merchantCategory: "Food",
          amount: 1500,
          currency: "INR",
          businessPurpose: "Dinner",
          receiptText: "PUNJAB GRILL\nPaneer & Naan\nTotal: ₹1,500",
        },
      ],
    },
    {
      id: "TC-04",
      name: "Alcohol bill (Beer item)",
      targetId: "T-4",
      expectedDecision: "Rejected",
      expectedApproved: 0,
      claims: [
        {
          id: "T-4",
          employeeId: "E-4",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Sales",
          expenseDate: "2026-12-03",
          merchantName: "Irish House",
          merchantCategory: "Food",
          amount: 2000,
          currency: "INR",
          businessPurpose: "Dinner",
          receiptText: "THE IRISH HOUSE\n1x Draught Beer Pitcher ₹1,050\nTotal: ₹2,000",
        },
      ],
    },
    {
      id: "TC-05",
      name: "Weekend meal without approval",
      targetId: "T-5",
      expectedDecision: "Flagged for Clarification",
      expectedApproved: 0,
      claims: [
        {
          id: "T-5",
          employeeId: "E-5",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Engineering",
          expenseDate: "2026-12-06",
          merchantName: "Toit",
          merchantCategory: "Food",
          amount: 920,
          currency: "INR",
          businessPurpose: "Sunday meal",
          receiptText: "TOIT KITCHEN\nPizza ₹920\nTotal: ₹920",
        },
      ],
    },
    {
      id: "TC-06",
      name: "Duplicate receipt detection",
      targetId: "T-6A",
      expectedDecision: "Flagged for Clarification",
      expectedApproved: 0,
      claims: [
        {
          id: "T-6A",
          employeeId: "E-6",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Marketing",
          expenseDate: "2026-12-03",
          expenseTime: "10:15",
          merchantName: "Meru Cab",
          merchantCategory: "Taxi",
          amount: 1450,
          currency: "INR",
          businessPurpose: "Cab",
          receiptText: "MERU CAB\nInvoice #MC-4410\nTotal: ₹1,450",
        },
        {
          id: "T-6B",
          employeeId: "E-6",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Marketing",
          expenseDate: "2026-12-03",
          expenseTime: "10:15",
          merchantName: "Meru Cab",
          merchantCategory: "Taxi",
          amount: 1450,
          currency: "INR",
          businessPurpose: "Cab duplicate",
          receiptText: "MERU CAB\nInvoice #MC-4410\nTotal: ₹1,450",
        },
      ],
    },
    {
      id: "TC-07",
      name: "Multiple split bills below ₹5,000",
      targetId: "T-7A",
      expectedDecision: "Flagged for Clarification",
      expectedApproved: 0,
      claims: [
        {
          id: "T-7A",
          employeeId: "E-7",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Sales",
          expenseDate: "2026-12-04",
          expenseTime: "19:15",
          merchantName: "Spice Garden",
          merchantCategory: "Client Dinner",
          amount: 4900,
          currency: "INR",
          businessPurpose: "Client dinner",
          receiptText: "SPICE GARDEN\nBill 1\nTotal: ₹4,900",
        },
        {
          id: "T-7B",
          employeeId: "E-7",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Sales",
          expenseDate: "2026-12-04",
          expenseTime: "19:28",
          merchantName: "Spice Garden Restro",
          merchantCategory: "Client Dinner",
          amount: 4850,
          currency: "INR",
          businessPurpose: "Client dinner",
          receiptText: "SPICE GARDEN RESTRO\nBill 2\nTotal: ₹4,850",
        },
      ],
    },
    {
      id: "TC-08",
      name: "Missing receipt text",
      targetId: "T-8",
      expectedDecision: "Flagged for Clarification",
      expectedApproved: 0,
      claims: [
        {
          id: "T-8",
          employeeId: "E-8",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "HR",
          expenseDate: "2026-12-04",
          merchantName: "City Cafe",
          merchantCategory: "Food",
          amount: 700,
          currency: "INR",
          businessPurpose: "Lunch",
          receiptText: "",
        },
      ],
    },
    {
      id: "TC-09",
      name: "Receipt amount mismatch",
      targetId: "T-9",
      expectedDecision: "Flagged for Clarification",
      expectedApproved: 0,
      claims: [
        {
          id: "T-9",
          employeeId: "E-9",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "HR",
          expenseDate: "2026-12-04",
          merchantName: "ABC Restaurant",
          merchantCategory: "Food",
          amount: 1450,
          currency: "INR",
          businessPurpose: "Lunch",
          receiptText: "ABC RESTAURANT\nLunch ₹1,150 + GST ₹150\nTotal: ₹1,300",
        },
      ],
    },
    {
      id: "TC-10",
      name: "Corrupted / unreadable PDF scan (Safe Failure)",
      targetId: "T-10",
      expectedDecision: "Flagged for Clarification",
      expectedApproved: 0,
      claims: [
        {
          id: "T-10",
          employeeId: "E-10",
          employeeName: "Test User",
          employeeEmail: "t@co.com",
          department: "Sales",
          expenseDate: "2026-12-04",
          merchantName: "Paper Receipt",
          merchantCategory: "Food",
          amount: 950,
          currency: "INR",
          businessPurpose: "Lunch",
          receiptText: "Faded print... unreadable item... total ???",
        },
      ],
    },
  ];

  return cases.map((tc) => {
    const target = tc.claims.find((c) => c.id === tc.targetId)!;
    const result = evaluateClaimDeterministically(target, tc.claims);
    const passed =
      result.decision === tc.expectedDecision &&
      Math.abs(result.approved - tc.expectedApproved) < 0.01;
    return {
      id: tc.id,
      name: tc.name,
      expectedDecision: tc.expectedDecision,
      actualDecision: result.decision,
      expectedApproved: tc.expectedApproved,
      actualApproved: result.approved,
      passed,
      explanation: result.reason,
    };
  });
}

export function runDeterministicPolicyAudit(
  batchId: string,
  batchName: string,
  claims: ExpenseClaim[]
): BatchAuditResponse {
  const signalsByClaim = buildDeterministicSignals(claims);
  const nowIso = new Date().toISOString();

  const results: AuditedClaimResult[] = claims.map((claim) => {
    const signals = signalsByClaim.get(claim.id)!;
    const receiptLines = (claim.receiptText || "").split("\n");
    const alcoholRegex =
      /\b(alcohol|beer|wine|whisky|whiskey|vodka|rum|gin|cocktail|bar tab|draught|spirits)\b/i;
    const alcoholLines = receiptLines
      .map((l) => l.trim())
      .filter((l) => alcoholRegex.test(l));
    const hasAlcohol =
      alcoholRegex.test(claim.merchantCategory) || alcoholLines.length > 0;

    let decision: AuditDecision = "Auto-Approved";
    let approvedAmount = claim.amount;
    let flaggedAmount = 0;
    let rejectedAmount = 0;
    const violatedClauses: ViolatedClause[] = [];
    let reason = `Compliant ${signals.dayOfWeek} ${claim.merchantCategory.toLowerCase()} claim within company policy limits.`;
    let flaggedLineItems: string[] = [];
    let splitGroupLabel: string | undefined;
    let duplicateGroupLabel: string | undefined;
    let safeCheckTriggered = false;
    let emailClause = "";
    let emailDetails = "";

    const catLower = claim.merchantCategory.toLowerCase();
    const capClause: ViolatedClause = catLower.includes("hotel")
      ? { policyId: "POL-01", clauseCode: "Policy 1.1", clauseTitle: "Hotel Stay Limit" }
      : catLower.includes("taxi") || catLower.includes("cab")
      ? { policyId: "POL-02", clauseCode: "Policy 1.2", clauseTitle: "Taxi & Local Travel Limit" }
      : { policyId: "POL-03", clauseCode: "Policy 2.1", clauseTitle: "Daily Food Allowance" };

    if (signals.receiptIssue) {
      decision = "Flagged for Clarification";
      approvedAmount = 0;
      flaggedAmount = claim.amount;
      safeCheckTriggered = true;
      violatedClauses.push({
        policyId: "POL-07",
        clauseCode: "Policy 6.1",
        clauseTitle: "Receipt Integrity & Safe Handling",
      });
      reason = `${signals.receiptIssue} Held safely at ₹0 under Policy 6.1.`;
      emailClause = "Policy 6.1 (Receipt Integrity & Safe Handling)";
      emailDetails =
        "The attached receipt print is unreadable or incomplete, so we could not verify the line items. Could you please reply with a clearer copy or PDF receipt?";
    } else if (signals.amountMismatchNote) {
      decision = "Flagged for Clarification";
      approvedAmount = 0;
      flaggedAmount = claim.amount;
      safeCheckTriggered = true;
      violatedClauses.push({
        policyId: "POL-07",
        clauseCode: "Policy 6.1",
        clauseTitle: "Receipt Integrity & Safe Handling",
      });
      reason = `${signals.amountMismatchNote} Held safely at ₹0 under Policy 6.1.`;
      emailClause = "Policy 6.1 (Receipt Integrity & Safe Handling)";
      emailDetails = `${signals.amountMismatchNote} Could you please confirm the final amount or upload the itemized tax receipt?`;
    } else if (hasAlcohol) {
      decision = "Rejected";
      approvedAmount = 0;
      rejectedAmount = claim.amount;
      flaggedLineItems = alcoholLines.length > 0 ? alcoholLines : [claim.merchantCategory];
      violatedClauses.push({
        policyId: "POL-05",
        clauseCode: "Policy 4.2",
        clauseTitle: "Alcohol Not Allowed",
      });
      reason = `Rejected under Policy 4.2: alcoholic beverages are strictly non-reimbursable (${flaggedLineItems.join(", ")}).`;
      emailClause = "Policy 4.2 (Alcohol Not Allowed)";
      emailDetails =
        "Alcoholic beverages on corporate receipts cannot be reimbursed under company travel and entertainment rules. Please submit an itemized food-only receipt if applicable.";
    } else if (signals.duplicateCandidateWith.length > 0) {
      decision = "Flagged for Clarification";
      approvedAmount = 0;
      flaggedAmount = claim.amount;
      duplicateGroupLabel = "Duplicate Group";
      violatedClauses.push({
        policyId: "POL-06",
        clauseCode: "Policy 5.3",
        clauseTitle: "Split Billing & Duplicate Detection",
      });
      reason = `Matches another submission (${signals.duplicateCandidateWith.join(", ")}) on date, amount, and merchant under Policy 5.3.`;
      emailClause = "Policy 5.3 (Split Billing & Duplicate Detection)";
      emailDetails = `This receipt appears to match ${signals.duplicateCandidateWith.join(", ")}. Could you confirm whether these are separate trips or a duplicate entry?`;
    } else if (signals.splitBillingCandidateWith.length > 0) {
      decision = "Flagged for Clarification";
      approvedAmount = 0;
      flaggedAmount = claim.amount;
      splitGroupLabel = "Split-Billing Group";
      violatedClauses.push({
        policyId: "POL-06",
        clauseCode: "Policy 5.3",
        clauseTitle: "Split Billing & Duplicate Detection",
      });
      reason = `Consecutive bill below ₹5,000 threshold at similar merchant (${signals.splitBillingCandidateWith.join(", ")}) flagged under Policy 5.3.`;
      emailClause = "Policy 5.3 (Split Billing & Duplicate Detection)";
      emailDetails = `We noticed consecutive receipts below the ₹5,000 approval threshold at ${claim.merchantName} on ${claim.expenseDate} (${signals.splitBillingCandidateWith.join(", ")}). Please share the consolidated bill and manager sign-off.`;
    } else if (signals.isWeekend && !claim.preApprovalId) {
      decision = "Flagged for Clarification";
      approvedAmount = 0;
      flaggedAmount = claim.amount;
      violatedClauses.push({
        policyId: "POL-04",
        clauseCode: "Policy 3.1",
        clauseTitle: "Weekend Meals & Travel",
      });
      reason = `${signals.dayOfWeek} expense (${claim.expenseDate}) has no manager Pre-Approval ID under Policy 3.1.`;
      emailClause = "Policy 3.1 (Weekend Meals & Travel)";
      emailDetails = `Weekend claims (${signals.dayOfWeek}, ${claim.expenseDate}) require prior manager sign-off. Please reply with your Pre-Approval ID so we can process reimbursement.`;
    } else if (signals.anomalyNote) {
      decision = "Flagged for Clarification";
      approvedAmount = 0;
      flaggedAmount = claim.amount;
      violatedClauses.push(capClause);
      reason = signals.anomalyNote;
      emailClause = `${capClause.clauseCode} (${capClause.clauseTitle})`;
      emailDetails = `${signals.anomalyNote} Could you confirm attendee count or share business context for this higher-than-usual meal claim?`;
    } else if (signals.ruleExcessAmount > 0) {
      decision = "Auto-Approved";
      approvedAmount = signals.ruleEligibleAmount;
      rejectedAmount = signals.ruleExcessAmount;
      violatedClauses.push(capClause);
      reason = `Partially approved ₹${approvedAmount.toLocaleString("en-IN")} within daily ${claim.merchantCategory} limit; excess ₹${rejectedAmount.toLocaleString("en-IN")} rejected under ${capClause.clauseCode}.`;
      emailClause = `${capClause.clauseCode} (${capClause.clauseTitle})`;
      emailDetails = `Your claim of ₹${claim.amount.toLocaleString("en-IN")} exceeds the daily cap, so ₹${approvedAmount.toLocaleString("en-IN")} has been approved and the excess ₹${rejectedAmount.toLocaleString("en-IN")} could not be reimbursed.`;
    }

    const firstName = claim.employeeName.split(" ")[0] || claim.employeeName;
    const clarificationEmail =
      decision !== "Auto-Approved" || rejectedAmount > 0
        ? {
            subject: `Clarification needed for expense ${claim.id} (${claim.merchantName})`,
            recipientName: claim.employeeName,
            recipientEmail: claim.employeeEmail,
            body: `Hi ${firstName},\n\nThank you for submitting your expense claim (${claim.id} — ${claim.merchantName}, ₹${claim.amount.toLocaleString("en-IN")} on ${claim.expenseDate}).\n\nUnder ${emailClause}, ${emailDetails}\n\nRegards,\nFinance Audit Team`,
          }
        : undefined;

    const auditTrace: AuditTraceStep[] = [
      {
        tool: "Receipt Parser",
        status: signals.receiptIssue || signals.amountMismatchNote ? "Warning" : "Pass",
        detail:
          signals.receiptIssue ||
          signals.amountMismatchNote ||
          `Verified ${claim.merchantName} receipt for ₹${claim.amount.toLocaleString("en-IN")}.`,
      },
      {
        tool: "Policy Engine",
        status:
          decision === "Rejected"
            ? "Violation"
            : (signals.isWeekend && !claim.preApprovalId) || signals.ruleExcessAmount > 0
            ? "Warning"
            : "Pass",
        detail:
          signals.isWeekend && !claim.preApprovalId
            ? `${signals.dayOfWeek} expense missing manager pre-approval (Policy 3.1).`
            : signals.ruleExcessAmount > 0
            ? `Eligible ₹${signals.ruleEligibleAmount.toLocaleString("en-IN")}, excess ₹${signals.ruleExcessAmount.toLocaleString("en-IN")}.`
            : `Checked against daily category limits (${claim.merchantCategory}).`,
      },
      {
        tool: "Split & Duplicate Detector",
        status:
          signals.splitBillingCandidateWith.length > 0 ||
          signals.duplicateCandidateWith.length > 0
            ? "Warning"
            : "Pass",
        detail:
          signals.splitBillingCandidateWith.length > 0
            ? `Grouped with ${signals.splitBillingCandidateWith.join(", ")} (Policy 5.3).`
            : signals.duplicateCandidateWith.length > 0
            ? `Matches ${signals.duplicateCandidateWith.join(", ")} (Policy 5.3).`
            : "No consecutive split or duplicate bills found.",
      },
      {
        tool: "Anomaly Analyzer",
        status: signals.anomalyNote ? "Warning" : "Pass",
        detail:
          signals.anomalyNote ||
          "Spend pattern is within normal employee historical range.",
      },
      {
        tool: "Decision Engine",
        status:
          decision === "Auto-Approved"
            ? "Pass"
            : decision === "Flagged for Clarification"
            ? "Warning"
            : "Violation",
        detail: `${decision} — Approved ₹${approvedAmount.toLocaleString("en-IN")}. ${reason}`,
      },
    ];

    return {
      claimId: claim.id,
      decision,
      approvedAmount: Number(approvedAmount.toFixed(2)),
      flaggedAmount: Number(flaggedAmount.toFixed(2)),
      rejectedAmount: Number(rejectedAmount.toFixed(2)),
      violatedClauses,
      reason,
      flaggedLineItems,
      splitGroupLabel,
      duplicateGroupLabel,
      safeCheckTriggered,
      auditTrace,
      clarificationEmail,
      deterministicSignals: signals,
    };
  });

  const claimById = new Map(claims.map((c) => [c.id, c]));
  const logEntries: AuditLogEntry[] = results.map((r, idx) => {
    const c = claimById.get(r.claimId)!;
    return {
      logId: `LOG-${Date.now()}-${idx + 1}`,
      claimId: r.claimId,
      employeeId: c.employeeId,
      employeeName: c.employeeName,
      department: c.department,
      merchantName: c.merchantName,
      decision: r.decision,
      policyIds: r.violatedClauses.map((v) => v.policyId || v.clauseCode),
      reason: r.reason,
      submittedAmount: c.amount,
      approvedAmount: r.approvedAmount,
      timestamp: nowIso,
    };
  });
  appendAuditLogs(logEntries);

  const counts = {
    autoApproved: results.filter((r) => r.decision === "Auto-Approved").length,
    flagged: results.filter((r) => r.decision === "Flagged for Clarification").length,
    rejected: results.filter((r) => r.decision === "Rejected").length,
  };

  const departments: Department[] = ["Sales", "Marketing", "HR", "Engineering"];
  const departmentInsights: DepartmentPatternInsight[] = departments.map((dept) => {
    const hist = HISTORICAL_VIOLATION_RECORDS.filter((h) => h.department === dept);
    const currentBreaches = results.filter((r) => {
      const c = claimById.get(r.claimId);
      return (
        c?.department === dept &&
        (r.decision !== "Auto-Approved" || r.rejectedAmount > 0)
      );
    });
    const histSum = hist.reduce((s, h) => s + h.amount, 0);
    const currSum = currentBreaches.reduce(
      (s, r) => s + r.flaggedAmount + r.rejectedAmount,
      0
    );
    const totalReviewed =
      HISTORICAL_DEPARTMENT_TOTAL_CLAIMS[dept] +
      claims.filter((c) => c.department === dept).length;
    const totalViolations = hist.length + currentBreaches.length;
    const violationRatePct = Number(
      ((totalViolations / Math.max(1, totalReviewed)) * 100).toFixed(1)
    );

    return {
      department: dept,
      historicalClaims: HISTORICAL_DEPARTMENT_TOTAL_CLAIMS[dept],
      historicalViolations: hist.length,
      currentBatchViolations: currentBreaches.length,
      violationRatePct,
      totalRejectedOrFlaggedAmount: Number((histSum + currSum).toFixed(2)),
      commonIssue: hist[0]?.issue ?? "None",
      note: `${totalViolations} violations across ${totalReviewed} claims (${violationRatePct}% violation rate).`,
    };
  });

  return {
    batchId,
    batchName,
    auditedAt: nowIso,
    totalSubmitted: Number(claims.reduce((s, c) => s + (Number(c.amount) || 0), 0).toFixed(2)),
    totalAutoApproved: Number(results.reduce((s, r) => s + r.approvedAmount, 0).toFixed(2)),
    totalFlagged: Number(results.reduce((s, r) => s + r.flaggedAmount, 0).toFixed(2)),
    totalRejected: Number(results.reduce((s, r) => s + r.rejectedAmount, 0).toFixed(2)),
    suspiciousCount: results.filter(
      (r) =>
        Boolean(r.splitGroupLabel) ||
        Boolean(r.duplicateGroupLabel) ||
        Boolean(r.deterministicSignals.anomalyNote) ||
        Boolean(r.deterministicSignals.amountMismatchNote)
    ).length,
    counts,
    summaryNote: `Deterministic Policy Engine audit completed across ${claims.length} claims: ${counts.autoApproved} Auto-Approved, ${counts.flagged} Flagged for Clarification, ${counts.rejected} Rejected.`,
    results,
    departmentInsights,
  };
}

