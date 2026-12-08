export type Department = "Sales" | "Marketing" | "HR" | "Engineering";

export type AuditDecision =
  | "Auto-Approved"
  | "Flagged for Clarification"
  | "Rejected";

export interface PolicyClause {
  id: string;
  code: string;
  title: string;
  category: string;
  limitLabel: string;
  summary: string;
  fullText: string;
}

export interface AttachedReceiptFile {
  fileName: string;
  mimeType: string;
  base64Data: string;
  previewUrl?: string;
}

export interface ExtractedReceiptItem {
  name: string;
  amount: number;
}

export interface ExtractedReceiptData {
  merchant: string;
  date: string;
  items: ExtractedReceiptItem[];
  tax: number;
  total: number;
  currency: string;
  paymentMethod?: string;
  mismatchDetected?: boolean;
  mismatchNote?: string;
}

export interface ExpenseClaim {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  department: Department;
  expenseDate: string; // YYYY-MM-DD
  expenseTime?: string; // HH:mm
  merchantName: string;
  merchantCategory: string;
  amount: number;
  currency: string;
  preApprovalId?: string;
  businessPurpose: string;
  receiptText: string;
  attachedFile?: AttachedReceiptFile;
  extractedReceipt?: ExtractedReceiptData;
}

export interface ViolatedClause {
  policyId: string;
  clauseCode: string;
  clauseTitle: string;
}

export interface ClarificationEmail {
  subject: string;
  recipientName: string;
  recipientEmail: string;
  body: string;
}

export interface AuditTraceStep {
  tool: string;
  status: "Pass" | "Warning" | "Violation";
  detail: string;
}

export interface DeterministicSignals {
  dayOfWeek: string;
  isWeekend: boolean;
  splitBillingCandidateWith: string[];
  duplicateCandidateWith: string[];
  amountMismatchNote: string | null;
  anomalyNote: string | null;
  anomalyZScore: number | null;
  receiptIssue: string | null;
  ruleEligibleAmount: number;
  ruleExcessAmount: number;
}

export interface AuditedClaimResult {
  claimId: string;
  decision: AuditDecision;
  approvedAmount: number;
  flaggedAmount: number;
  rejectedAmount: number;
  violatedClauses: ViolatedClause[];
  reason: string;
  flaggedLineItems: string[];
  splitGroupLabel?: string;
  duplicateGroupLabel?: string;
  safeCheckTriggered: boolean;
  auditTrace: AuditTraceStep[];
  clarificationEmail?: ClarificationEmail;
  deterministicSignals: DeterministicSignals;
  manualOverride?: {
    decision: AuditDecision;
    approvedAmount: number;
    note: string;
    overriddenAt: string;
  };
}

export interface DepartmentPatternInsight {
  department: Department;
  historicalClaims: number;
  historicalViolations: number;
  currentBatchViolations: number;
  violationRatePct: number;
  totalRejectedOrFlaggedAmount: number;
  commonIssue: string;
  note: string;
}

export interface BatchAuditResponse {
  batchId: string;
  batchName: string;
  auditedAt: string;
  totalSubmitted: number;
  totalAutoApproved: number;
  totalFlagged: number;
  totalRejected: number;
  suspiciousCount: number;
  counts: {
    autoApproved: number;
    flagged: number;
    rejected: number;
  };
  summaryNote: string;
  results: AuditedClaimResult[];
  departmentInsights: DepartmentPatternInsight[];
}

export interface HistoricalViolationRecord {
  id: string;
  month: string;
  employeeId: string;
  employeeName: string;
  department: Department;
  category: string;
  issue: string;
  clauseCode: string;
  amount: number;
  decision: AuditDecision;
}

export interface AuditLogEntry {
  logId: string;
  claimId: string;
  employeeId: string;
  employeeName: string;
  department: Department;
  merchantName: string;
  decision: AuditDecision;
  policyIds: string[];
  reason: string;
  submittedAmount: number;
  approvedAmount: number;
  timestamp: string;
}

export interface PolicyTestCaseResult {
  id: string;
  name: string;
  expectedDecision: AuditDecision;
  actualDecision: AuditDecision;
  expectedApproved: number;
  actualApproved: number;
  passed: boolean;
  explanation: string;
}

export interface SampleBatch {
  id: string;
  name: string;
  description: string;
  claims: ExpenseClaim[];
}
