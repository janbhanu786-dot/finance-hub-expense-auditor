import {
  COMPANY_POLICY_JSON,
  EMPLOYEE_HISTORICAL_MEAL_AMOUNTS,
} from "../src/data/policyAndSamples.ts";
import type {
  AuditDecision,
  DeterministicSignals,
  ExpenseClaim,
  PolicyTestCaseResult,
} from "../src/types/audit.ts";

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
