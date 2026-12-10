import { GoogleGenAI, Type } from "@google/genai";
import {
  COMPANY_POLICY_RULES,
  HISTORICAL_DEPARTMENT_TOTAL_CLAIMS,
  HISTORICAL_VIOLATION_RECORDS,
  POLICY_LIMITS,
} from "../src/data/policyAndSamples.ts";
import type {
  AuditDecision,
  AuditLogEntry,
  AuditedClaimResult,
  BatchAuditResponse,
  Department,
  DepartmentPatternInsight,
  ExpenseClaim,
  ExtractedReceiptData,
  AuditTraceStep,
} from "../src/types/audit.ts";
import { appendAuditLogs } from "./auditLogStore.ts";
import { buildDeterministicSignals } from "./policyAndFraud.ts";

const PRIMARY_MODEL = "gemini-4-hydrogen";
const FALLBACK_MODEL = "gemini-3.1-flash-lite";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientHighDemandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /503|UNAVAILABLE|high demand|overloaded|429|ECONNRESET|ETIMEDOUT|500|INTERNAL|aborted|timeout/i.test(
    msg
  );
}

export function formatFriendlyAuditError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (/API_KEY|PERMISSION_DENIED|403/i.test(msg)) {
    return "Access key is missing or invalid. Please verify it in Settings > Secrets.";
  }
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(msg)) {
    return "The verification service is temporarily busy due to high traffic. Please wait a few seconds and try again.";
  }
  if (/aborted|timeout|ETIMEDOUT/i.test(msg)) {
    return "The verification service took too long to respond. Please try again in a few seconds.";
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return "Too many requests in a short time. Please wait a moment and try again.";
  }
  return msg || "Could not complete the expense audit.";
}

function createGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error(
      "Service configuration key is missing. Please add your key in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 20000,
      retryOptions: { attempts: 1 },
      headers: {
        "User-Agent": "finance-hub-auditor",
      },
    },
  });
}

async function generateWithFallback(
  ai: GoogleGenAI,
  parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  >,
  systemInstruction: string,
  responseSchema: Record<string, unknown>
): Promise<string> {
  const attempts: Array<{ model: string; delayMs: number }> = [
    { model: PRIMARY_MODEL, delayMs: 0 },
    { model: FALLBACK_MODEL, delayMs: 300 },
    { model: FALLBACK_MODEL, delayMs: 1000 },
  ];

  let lastError: unknown = null;

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema,
          seed: 42,
        },
      });
      const text = response.text?.trim();
      if (!text) {
        throw new Error("Verification service returned an empty response.");
      }
      return text;
    } catch (err: unknown) {
      lastError = err;
      if (!isTransientHighDemandError(err)) {
        throw new Error(formatFriendlyAuditError(err));
      }
    }
  }

  throw new Error(formatFriendlyAuditError(lastError));
}

const RECEIPT_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    merchant: { type: Type.STRING },
    date: { type: Type.STRING, description: "YYYY-MM-DD if visible, else raw date" },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          amount: { type: Type.NUMBER },
        },
        required: ["name", "amount"],
      },
    },
    tax: { type: Type.NUMBER },
    total: { type: Type.NUMBER },
    currency: { type: Type.STRING },
    paymentMethod: { type: Type.STRING },
  },
  required: ["merchant", "date", "items", "tax", "total", "currency", "paymentMethod"],
};

export async function extractReceiptStructured(input: {
  receiptText?: string;
  mimeType?: string;
  base64Data?: string;
  claimedAmount?: number;
}): Promise<ExtractedReceiptData> {
  const ai = createGenAIClient();
  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [
    {
      text: `Extract structured line items, merchant name, date, tax, total, currency, and payment method from this receipt. If any field is illegible, return 0 or "Unknown".\n\nReceipt text (if any):\n${input.receiptText || "(See attached receipt image/PDF)"}`,
    },
  ];

  if (input.base64Data && input.mimeType) {
    parts.push({
      inlineData: {
        mimeType: input.mimeType,
        data: input.base64Data,
      },
    });
  }

  const rawText = await generateWithFallback(
    ai,
    parts,
    "You extract accurate structured receipt JSON from uploaded receipts and text. Never invent numbers that are not present.",
    RECEIPT_EXTRACTION_SCHEMA
  );

  const extracted = JSON.parse(rawText) as ExtractedReceiptData;
  if (
    typeof input.claimedAmount === "number" &&
    input.claimedAmount > 0 &&
    extracted.total > 0 &&
    Math.abs(input.claimedAmount - extracted.total) > 1
  ) {
    extracted.mismatchDetected = true;
    extracted.mismatchNote = `Claimed ${input.claimedAmount} does not match extracted receipt total ${extracted.total} ${extracted.currency}.`;
  } else {
    extracted.mismatchDetected = false;
  }

  return extracted;
}

const AUDIT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summaryNote: {
      type: Type.STRING,
      description:
        "2-sentence summary of batch results covering approved amounts, flagged split/duplicate/weekend bills, and rejected items.",
    },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          claimId: { type: Type.STRING },
          decision: {
            type: Type.STRING,
            description:
              'Must be exactly "Auto-Approved", "Flagged for Clarification", or "Rejected".',
          },
          approvedAmount: {
            type: Type.NUMBER,
            description:
              "Eligible INR amount approved. Clean Food bills above ₹1,000 approve ₹1,000. Clean Hotel bills above ₹5,000 approve ₹5,000. Flagged or Rejected claims must be 0.",
          },
          violatedClauses: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                policyId: { type: Type.STRING },
                clauseCode: { type: Type.STRING },
                clauseTitle: { type: Type.STRING },
              },
              required: ["policyId", "clauseCode", "clauseTitle"],
            },
          },
          reason: {
            type: Type.STRING,
            description:
              "Clear, explainable reason citing exact Policy code and evidence.",
          },
          flaggedLineItems: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          splitGroupLabel: { type: Type.STRING },
          duplicateGroupLabel: { type: Type.STRING },
          clarificationEmailSubject: { type: Type.STRING },
          clarificationEmailBody: { type: Type.STRING },
        },
        required: [
          "claimId",
          "decision",
          "approvedAmount",
          "violatedClauses",
          "reason",
          "flaggedLineItems",
          "splitGroupLabel",
          "duplicateGroupLabel",
          "clarificationEmailSubject",
          "clarificationEmailBody",
        ],
      },
    },
    departmentNotes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          department: { type: Type.STRING },
          commonIssue: { type: Type.STRING },
          note: { type: Type.STRING },
        },
        required: ["department", "commonIssue", "note"],
      },
    },
  },
  required: ["summaryNote", "items", "departmentNotes"],
};

interface AuditModelOutput {
  summaryNote: string;
  items: Array<{
    claimId: string;
    decision: string;
    approvedAmount: number;
    violatedClauses: Array<{
      policyId: string;
      clauseCode: string;
      clauseTitle: string;
    }>;
    reason: string;
    flaggedLineItems: string[];
    splitGroupLabel: string;
    duplicateGroupLabel: string;
    clarificationEmailSubject: string;
    clarificationEmailBody: string;
  }>;
  departmentNotes: Array<{
    department: string;
    commonIssue: string;
    note: string;
  }>;
}

function normalizeDecision(raw: string): AuditDecision {
  if (raw === "Auto-Approved") return "Auto-Approved";
  if (raw === "Rejected") return "Rejected";
  return "Flagged for Clarification";
}

export async function runComplianceAudit(
  batchId: string,
  batchName: string,
  claims: ExpenseClaim[]
): Promise<BatchAuditResponse> {
  if (!Array.isArray(claims) || claims.length === 0) {
    throw new Error("Please add at least one expense claim before running the audit.");
  }

  const ai = createGenAIClient();
  const signalsByClaim = buildDeterministicSignals(claims);

  const policyText = COMPANY_POLICY_RULES.map(
    (c) => `${c.id} | ${c.code} (${c.title} — ${c.limitLabel}): ${c.fullText}`
  ).join("\n");

  const limitsText = POLICY_LIMITS.map(
    (l) => `- ${l.label}: ₹${l.amount.toLocaleString("en-IN")} ${l.unit}`
  ).join("\n");

  const historyText = HISTORICAL_VIOLATION_RECORDS.map(
    (h) =>
      `${h.month} | ${h.department} | ${h.employeeName} | ${h.issue} (${h.clauseCode}) | ₹${h.amount}`
  ).join("\n");

  const serializedClaims = claims.map((c) => {
    const signals = signalsByClaim.get(c.id)!;
    return {
      claimId: c.id,
      employeeId: c.employeeId,
      employeeName: c.employeeName,
      department: c.department,
      expenseDate: c.expenseDate,
      expenseTime: c.expenseTime || "",
      dayOfWeek: signals.dayOfWeek,
      isWeekend: signals.isWeekend,
      merchantName: c.merchantName,
      merchantCategory: c.merchantCategory,
      amountINR: c.amount,
      preApprovalId: c.preApprovalId || "None",
      businessPurpose: c.businessPurpose,
      deterministicChecks: {
        ruleEligibleAmount: signals.ruleEligibleAmount,
        ruleExcessAmount: signals.ruleExcessAmount,
        possibleSplitWith: signals.splitBillingCandidateWith,
        possibleDuplicateWith: signals.duplicateCandidateWith,
        amountMismatchNote: signals.amountMismatchNote,
        anomalyNote: signals.anomalyNote,
        receiptIssue: signals.receiptIssue,
      },
      receiptText: c.receiptText,
      hasAttachment: Boolean(c.attachedFile?.base64Data),
    };
  });

  const systemInstruction = `You are a Corporate Expense Reimbursement Auditor checking employee bills in INR (₹).
Coordinate verified tool checks and produce clear, explainable decisions:

1. Alcohol (POL-05 / Policy 4.2): Any alcohol item (beer, wine, whisky, cocktails, spirits, bar tab, draught) -> decision "Rejected", approvedAmount = 0.
2. Daily Caps (POL-01 Hotel ₹5,000, POL-02 Taxi ₹2,000, POL-03 Food ₹1,000): If a clean weekday meal claim is ₹1,500, set decision "Auto-Approved", approvedAmount = 1000, cite POL-03 / Policy 2.1 explaining ₹1,000 approved and ₹500 excess rejected, and draft a polite email explaining the cap excess.
3. Weekend Rules (POL-04 / Policy 3.1): Saturday/Sunday without preApprovalId -> decision "Flagged for Clarification", approvedAmount = 0.
4. Split Billing & Duplicates (POL-06 / Policy 5.3): If possibleSplitWith or possibleDuplicateWith is non-empty -> NEVER reject without proof; mark "Flagged for Clarification", approvedAmount = 0, set splitGroupLabel ("Split Group 1") or duplicateGroupLabel ("Duplicate Pair 1"), and explain clearly.
5. Receipt Integrity & Amount Mismatch (POL-07 / Policy 6.1): If receiptIssue or amountMismatchNote is non-null -> fail safely: mark "Flagged for Clarification", approvedAmount = 0.
6. Statistical Anomaly: If anomalyNote is present and no hard violation occurred, mark "Flagged for Clarification" (approvedAmount = 0) for human review — never auto-declare fraud from anomaly alone.
7. Clarification Email: Draft a polite email signed "Regards,\\nFinance Audit Team" for every Flagged, Rejected, or partially capped claim citing exact Policy code(s).

POLICY RULES:
${policyText}

LIMITS:
${limitsText}`;

  const CHUNK_SIZE = 5;
  const claimChunks: ExpenseClaim[][] = [];
  for (let i = 0; i < claims.length; i += CHUNK_SIZE) {
    claimChunks.push(claims.slice(i, i + CHUNK_SIZE));
  }

  const chunkOutputs = await Promise.all(
    claimChunks.map(async (chunk, chunkIndex) => {
      const chunkClaimIds = new Set(chunk.map((c) => c.id));
      const chunkSerialized = serializedClaims.filter((sc) =>
        chunkClaimIds.has(sc.claimId)
      );

      const promptText = `Audit these ${chunk.length} claims (batch segment ${
        chunkIndex + 1
      }/${claimChunks.length}) for "${batchName}". Keep reasons concise (1-2 sentences) and clarification emails concise.
Also summarize repeat patterns across Sales, Marketing, HR, and Engineering.

HISTORICAL RECORDS:
${historyText}

CLAIMS:
${JSON.stringify(chunkSerialized, null, 2)}`;

      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [{ text: promptText }];

      for (const claim of chunk) {
        if (claim.attachedFile?.base64Data && claim.attachedFile?.mimeType) {
          parts.push({
            text: `Attached receipt file for ${claim.id} (${claim.employeeName}, ${claim.merchantName}, ₹${claim.amount}):`,
          });
          parts.push({
            inlineData: {
              mimeType: claim.attachedFile.mimeType,
              data: claim.attachedFile.base64Data,
            },
          });
        }
      }

      const rawText = await generateWithFallback(
        ai,
        parts,
        systemInstruction,
        AUDIT_RESPONSE_SCHEMA
      );

      try {
        return JSON.parse(rawText) as AuditModelOutput;
      } catch {
        throw new Error("Could not parse the audit response.");
      }
    })
  );

  const parsed: AuditModelOutput = {
    summaryNote: chunkOutputs[0]?.summaryNote || "",
    items: chunkOutputs.flatMap((o) => o.items || []),
    departmentNotes: chunkOutputs[0]?.departmentNotes || [],
  };

  const resultMap = new Map(parsed.items.map((item) => [item.claimId, item]));
  const nowIso = new Date().toISOString();

  const reconciledResults: AuditedClaimResult[] = claims.map((claim) => {
    const signals = signalsByClaim.get(claim.id)!;
    const item = resultMap.get(claim.id);

    const buildAuditTrace = (
      decision: AuditDecision,
      approved: number,
      reason: string
    ): AuditTraceStep[] => [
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
            : signals.isWeekend && !claim.preApprovalId
            ? "Warning"
            : signals.ruleExcessAmount > 0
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
        detail: `${decision} — Approved ₹${approved.toLocaleString("en-IN")}. ${reason}`,
      },
    ];

    if (!item) {
      const reason =
        "Could not complete verification. Held safely at ₹0 pending review under Policy 6.1.";
      return {
        claimId: claim.id,
        decision: "Flagged for Clarification",
        approvedAmount: 0,
        flaggedAmount: Number(claim.amount.toFixed(2)),
        rejectedAmount: 0,
        violatedClauses: [
          {
            policyId: "POL-07",
            clauseCode: "Policy 6.1",
            clauseTitle: "Receipt Integrity & Safe Handling",
          },
        ],
        reason,
        flaggedLineItems: [],
        safeCheckTriggered: true,
        auditTrace: buildAuditTrace("Flagged for Clarification", 0, reason),
        clarificationEmail: {
          subject: `Clarification needed for expense ${claim.id}`,
          recipientName: claim.employeeName,
          recipientEmail: claim.employeeEmail,
          body: `Hi ${claim.employeeName.split(" ")[0]},\n\nThank you for submitting your expense claim (${claim.merchantName}, ₹${claim.amount}).\n\nUnder Policy 6.1, we need a clearer copy of the receipt before processing reimbursement.\n\nRegards,\nFinance Audit Team`,
        },
        deterministicSignals: signals,
      };
    }

    let decision = normalizeDecision(item.decision);
    const safeCheckTriggered = Boolean(
      signals.receiptIssue || signals.amountMismatchNote
    );

    if (safeCheckTriggered) {
      decision = "Flagged for Clarification";
    }
    if (signals.isWeekend && !claim.preApprovalId && decision === "Auto-Approved") {
      decision = "Flagged for Clarification";
    }
    if (
      (signals.splitBillingCandidateWith.length > 0 ||
        signals.duplicateCandidateWith.length > 0 ||
        signals.anomalyNote) &&
      decision === "Auto-Approved"
    ) {
      decision = "Flagged for Clarification";
    }

    let approvedAmount = 0;
    let flaggedAmount = 0;
    let rejectedAmount = 0;

    if (safeCheckTriggered) {
      approvedAmount = 0;
      flaggedAmount = claim.amount;
    } else if (decision === "Auto-Approved") {
      const candidate = Math.min(
        claim.amount,
        signals.ruleEligibleAmount,
        Math.max(0, Number(item.approvedAmount) || 0)
      );
      approvedAmount = Number(candidate.toFixed(2));
      rejectedAmount = Number(Math.max(0, claim.amount - approvedAmount).toFixed(2));
    } else if (decision === "Flagged for Clarification") {
      approvedAmount = 0;
      flaggedAmount = Number(claim.amount.toFixed(2));
    } else {
      approvedAmount = 0;
      rejectedAmount = Number(claim.amount.toFixed(2));
    }

    const hasEmail =
      (decision !== "Auto-Approved" || rejectedAmount > 0) &&
      (item.clarificationEmailSubject?.trim() || item.clarificationEmailBody?.trim());

    return {
      claimId: claim.id,
      decision,
      approvedAmount,
      flaggedAmount,
      rejectedAmount,
      violatedClauses: item.violatedClauses || [],
      reason: item.reason,
      flaggedLineItems: item.flaggedLineItems || [],
      splitGroupLabel: item.splitGroupLabel?.trim() || undefined,
      duplicateGroupLabel: item.duplicateGroupLabel?.trim() || undefined,
      safeCheckTriggered,
      auditTrace: buildAuditTrace(decision, approvedAmount, item.reason),
      clarificationEmail: hasEmail
        ? {
            subject:
              item.clarificationEmailSubject?.trim() ||
              `Clarification needed for expense ${claim.id}`,
            recipientName: claim.employeeName,
            recipientEmail: claim.employeeEmail,
            body: item.clarificationEmailBody?.trim() || "",
          }
        : undefined,
      deterministicSignals: signals,
    };
  });

  // Append immutable audit logs to disk store
  const claimById = new Map(claims.map((c) => [c.id, c]));
  const logEntries: AuditLogEntry[] = reconciledResults.map((r, idx) => {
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

  const totalSubmitted = Number(
    claims.reduce((s, c) => s + (Number(c.amount) || 0), 0).toFixed(2)
  );
  const totalAutoApproved = Number(
    reconciledResults.reduce((s, r) => s + r.approvedAmount, 0).toFixed(2)
  );
  const totalFlagged = Number(
    reconciledResults.reduce((s, r) => s + r.flaggedAmount, 0).toFixed(2)
  );
  const totalRejected = Number(
    reconciledResults.reduce((s, r) => s + r.rejectedAmount, 0).toFixed(2)
  );
  const suspiciousCount = reconciledResults.filter(
    (r) =>
      Boolean(r.splitGroupLabel) ||
      Boolean(r.duplicateGroupLabel) ||
      Boolean(r.deterministicSignals.anomalyNote) ||
      Boolean(r.deterministicSignals.amountMismatchNote)
  ).length;

  const counts = {
    autoApproved: reconciledResults.filter((r) => r.decision === "Auto-Approved")
      .length,
    flagged: reconciledResults.filter(
      (r) => r.decision === "Flagged for Clarification"
    ).length,
    rejected: reconciledResults.filter((r) => r.decision === "Rejected").length,
  };

  const departments: Department[] = ["Sales", "Marketing", "HR", "Engineering"];
  const noteMap = new Map(
    (parsed.departmentNotes || []).map((d) => [d.department, d])
  );

  const departmentInsights: DepartmentPatternInsight[] = departments.map((dept) => {
    const hist = HISTORICAL_VIOLATION_RECORDS.filter((h) => h.department === dept);
    const currentBreaches = reconciledResults.filter((r) => {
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
    const deptNote = noteMap.get(dept);

    return {
      department: dept,
      historicalClaims: HISTORICAL_DEPARTMENT_TOTAL_CLAIMS[dept],
      historicalViolations: hist.length,
      currentBatchViolations: currentBreaches.length,
      violationRatePct,
      totalRejectedOrFlaggedAmount: Number((histSum + currSum).toFixed(2)),
      commonIssue: deptNote?.commonIssue || hist[0]?.issue || "None",
      note:
        deptNote?.note ||
        `${totalViolations} violations across ${totalReviewed} claims (${violationRatePct}% violation rate).`,
    };
  });

  return {
    batchId,
    batchName,
    auditedAt: nowIso,
    totalSubmitted,
    totalAutoApproved,
    totalFlagged,
    totalRejected,
    suspiciousCount,
    counts,
    summaryNote: parsed.summaryNote,
    results: reconciledResults,
    departmentInsights,
  };
}
