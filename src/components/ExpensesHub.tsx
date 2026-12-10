import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  FileText,
  Filter,
  History,
  ListChecks,
  Mail,
  Plus,
  ShieldAlert,
  Split,
  XCircle,
} from "lucide-react";
import { HISTORICAL_VIOLATION_RECORDS } from "../data/policyAndSamples.ts";
import type {
  AuditDecision,
  AuditedClaimResult,
  BatchAuditResponse,
  ExpenseClaim,
  SampleBatch,
} from "../types/audit.ts";

type SidebarFilter =
  | "all"
  | "pending"
  | "flagged"
  | "fraud"
  | "rejected";

interface ExpensesHubProps {
  batches: SampleBatch[];
  selectedBatchId: string;
  onSelectBatch: (batchId: string) => void;
  claims: ExpenseClaim[];
  auditResponse: BatchAuditResponse | null;
  isAuditing: boolean;
  auditError: string | null;
  onRunAudit: () => void;
  onRunRulesAudit: () => void;
  onOpenNewExpense: () => void;
  onOpenAuditLog: () => void;
  onOverrideResult: (
    claimId: string,
    decision: AuditDecision,
    approvedAmount: number,
    note: string
  ) => void;
}

function formatINR(value: number): string {
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function getInitials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function ExpensesHub({
  batches,
  selectedBatchId,
  onSelectBatch,
  claims,
  auditResponse,
  isAuditing,
  auditError,
  onRunAudit,
  onRunRulesAudit,
  onOpenNewExpense,
  onOpenAuditLog,
  onOverrideResult,
}: ExpensesHubProps) {
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>("all");
  const [selectedClaimId, setSelectedClaimId] = useState<string>(
    claims[0]?.id ?? ""
  );
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [copiedEmail, setCopiedEmail] = useState(false);

  const resultsByClaimId = useMemo(() => {
    const map = new Map<string, AuditedClaimResult>();
    if (auditResponse) {
      for (const r of auditResponse.results) {
        map.set(r.claimId, r);
      }
    }
    return map;
  }, [auditResponse]);

  const filteredQueue = useMemo(() => {
    return claims.filter((c) => {
      const res = resultsByClaimId.get(c.id);
      const decision = res?.manualOverride?.decision ?? res?.decision;

      if (sidebarFilter === "pending") {
        return !res || decision === "Flagged for Clarification";
      }
      if (sidebarFilter === "flagged") {
        return decision === "Flagged for Clarification";
      }
      if (sidebarFilter === "rejected") {
        return decision === "Rejected";
      }
      if (sidebarFilter === "fraud") {
        return (
          Boolean(res?.splitGroupLabel) ||
          Boolean(res?.duplicateGroupLabel) ||
          Boolean(res?.deterministicSignals.anomalyNote) ||
          Boolean(res?.deterministicSignals.amountMismatchNote)
        );
      }
      return true;
    });
  }, [claims, resultsByClaimId, sidebarFilter]);

  useEffect(() => {
    if (
      filteredQueue.length > 0 &&
      !filteredQueue.some((c) => c.id === selectedClaimId)
    ) {
      setSelectedClaimId(filteredQueue[0].id);
    }
  }, [filteredQueue, selectedClaimId]);

  const selectedClaim = useMemo(
    () =>
      claims.find((c) => c.id === selectedClaimId) ?? filteredQueue[0] ?? null,
    [claims, filteredQueue, selectedClaimId]
  );

  const selectedResult = selectedClaim
    ? resultsByClaimId.get(selectedClaim.id)
    : undefined;

  useEffect(() => {
    setEmailSubject(selectedResult?.clarificationEmail?.subject ?? "");
    setEmailBody(selectedResult?.clarificationEmail?.body ?? "");
    setCopiedEmail(false);
  }, [selectedClaim?.id, selectedResult]);

  const effectiveDecision =
    selectedResult?.manualOverride?.decision ?? selectedResult?.decision;
  const effectiveApproved =
    selectedResult?.manualOverride?.approvedAmount ??
    selectedResult?.approvedAmount ??
    0;

  const deptHistoryCount = useMemo(() => {
    if (!selectedClaim) return 0;
    return HISTORICAL_VIOLATION_RECORDS.filter(
      (h) => h.department === selectedClaim.department
    ).length;
  }, [selectedClaim]);

  const handleCopyEmail = async () => {
    if (!selectedClaim) return;
    const text = `To: ${selectedClaim.employeeEmail}\nSubject: ${emailSubject}\n\n${emailBody}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      setCopiedEmail(false);
    }
  };

  const renderHighlightedReceipt = (claim: ExpenseClaim, res?: AuditedClaimResult) => {
    const text = claim.receiptText || "(No receipt text provided)";
    const flagged = res?.flaggedLineItems ?? [];
    if (flagged.length === 0) {
      return (
        <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-700">
          {text}
        </pre>
      );
    }
    return (
      <div className="font-mono text-xs leading-relaxed text-slate-700 space-y-0.5">
        {text.split("\n").map((line, idx) => {
          const hit = flagged.some((item) => {
            const tok = item.split("₹")[0]?.trim().toLowerCase();
            return (
              line.toLowerCase().includes(item.toLowerCase()) ||
              (tok && tok.length >= 4 && line.toLowerCase().includes(tok))
            );
          });
          return (
            <div
              key={idx}
              className={
                hit
                  ? "bg-rose-100/80 text-rose-900 px-1.5 py-0.5 rounded font-medium"
                  : "px-1.5 py-0.5"
              }
            >
              {line || " "}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {auditError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900">
          <div className="flex items-start gap-2.5">
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Audit Request Failed: </span>
              {auditError}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRunAudit}
              disabled={isAuditing}
              className="px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-100/60 text-rose-900 font-semibold transition-colors disabled:opacity-50"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={onRunRulesAudit}
              disabled={isAuditing}
              className="px-3 py-1.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white font-semibold transition-colors disabled:opacity-50"
            >
              Run Rules-Based Audit
            </button>
          </div>
        </div>
      )}

      {/* 4-Pane Workspace */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[calc(100vh-140px)]">
        {/* Pane 1: Left Filter Sidebar */}
        <aside className="lg:col-span-2 bg-[#F8FAF9] border-b lg:border-b-0 lg:border-r border-slate-200 p-3.5 flex flex-col justify-between gap-4">
          <div className="space-y-1">
            {(
              [
                { id: "all", label: "All Spend", icon: ListChecks },
                { id: "pending", label: "Pending Review", icon: Clock },
                { id: "flagged", label: "Flagged Claims", icon: AlertTriangle },
                { id: "fraud", label: "Split & Alerts", icon: Split },
                { id: "rejected", label: "Rejected", icon: XCircle },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = sidebarFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSidebarFilter(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                    active
                      ? "bg-[#E6F2EC] text-[#14532D] font-semibold"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? "text-[#14532D]" : "text-slate-400"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onOpenNewExpense}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Expense
            </button>
            <button
              type="button"
              onClick={onOpenAuditLog}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <History className="w-3.5 h-3.5 text-slate-400" />
              Audit History Log
            </button>
          </div>
        </aside>

        {/* Pane 2: Expense Queue List */}
        <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col bg-white">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-500 tracking-wide">
                QUEUE: {filteredQueue.length} CLAIMS
              </span>
              <Filter className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <select
              aria-label="Select expense batch"
              value={selectedBatchId}
              onChange={(e) => onSelectBatch(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-[#14532D]"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              {selectedBatchId === "custom-queue" && (
                <option value="custom-queue">
                  Custom Queue ({claims.length} Claims)
                </option>
              )}
            </select>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-[680px]">
            {filteredQueue.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No claims match this filter.
              </div>
            ) : (
              filteredQueue.map((c) => {
                const res = resultsByClaimId.get(c.id);
                const decision = res?.manualOverride?.decision ?? res?.decision;
                const active = selectedClaim?.id === c.id;

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedClaimId(c.id)}
                    className={`w-full p-3.5 text-left transition-colors flex items-start gap-3 ${
                      active
                        ? "bg-[#EEF6F1]"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 font-semibold text-xs flex items-center justify-center shrink-0 mt-0.5">
                      {getInitials(c.employeeName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {c.merchantName}
                        </span>
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            decision === "Auto-Approved"
                              ? "text-emerald-700"
                              : decision === "Flagged for Clarification"
                              ? "text-amber-700"
                              : decision === "Rejected"
                              ? "text-rose-700"
                              : "text-slate-400"
                          }`}
                        >
                          {decision === "Auto-Approved"
                            ? "Approved"
                            : decision === "Flagged for Clarification"
                            ? "Flagged"
                            : decision === "Rejected"
                            ? "Rejected"
                            : "Pending"}
                        </span>
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {formatINR(c.amount)}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {c.employeeName} · {c.department}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Pane 3: Center Expense Detail & Policy Check */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 p-5 flex flex-col justify-between bg-white">
          {selectedClaim ? (
            <div className="space-y-5">
              {/* Breadcrumb & Header */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-emerald-800 tracking-wide">
                  {selectedClaim.merchantCategory} · {selectedClaim.department}
                </div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-2xl font-bold text-slate-900 leading-tight">
                      {selectedClaim.merchantName}
                    </h2>
                    <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                      Submitted on {selectedClaim.expenseDate} ·{" "}
                      {selectedClaim.id}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {formatINR(selectedClaim.amount)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowReceiptModal((v) => !v)}
                      className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap"
                    >
                      <FileText className="w-3 h-3" />
                      {showReceiptModal ? "Hide Receipt" : "View Receipt"}
                    </button>
                  </div>
                </div>
              </div>

              {/* 4-column Metadata Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-slate-100 text-xs">
                <div>
                  <div className="text-[10px] font-semibold text-slate-400">
                    STATUS
                  </div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      effectiveDecision === "Auto-Approved"
                        ? "text-emerald-700"
                        : effectiveDecision === "Flagged for Clarification"
                        ? "text-amber-700"
                        : effectiveDecision === "Rejected"
                        ? "text-rose-700"
                        : "text-slate-600"
                    }`}
                  >
                    {effectiveDecision ?? "Pending Check"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-slate-400">
                    EMPLOYEE
                  </div>
                  <div className="font-medium text-slate-800 mt-0.5 truncate">
                    {selectedClaim.employeeName}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-slate-400">
                    CATEGORY
                  </div>
                  <div className="font-medium text-slate-800 mt-0.5 truncate">
                    {selectedClaim.merchantCategory}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-slate-400">
                    APPROVAL ID
                  </div>
                  <div className="font-mono text-slate-700 mt-0.5">
                    {selectedClaim.preApprovalId || "None"}
                  </div>
                </div>
              </div>

              {/* Inline Expanded Receipt Drawer if toggled */}
              {showReceiptModal && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Itemized Receipt
                  </div>
                  {renderHighlightedReceipt(selectedClaim, selectedResult)}
                </div>
              )}

              {/* Audit Insights Callout */}
              {selectedResult ? (
                <div className="space-y-4">
                  <div
                    className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                      effectiveDecision === "Auto-Approved" &&
                      selectedResult.rejectedAmount === 0
                        ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                        : effectiveDecision === "Rejected"
                        ? "bg-rose-50 border-rose-200 text-rose-950"
                        : "bg-amber-50 border-amber-200 text-amber-950"
                    }`}
                  >
                    {effectiveDecision === "Auto-Approved" &&
                    selectedResult.rejectedAmount === 0 ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    ) : effectiveDecision === "Rejected" ? (
                      <XCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1">
                      <div className="font-semibold">Audit Insights</div>
                      <p className="leading-relaxed">{selectedResult.reason}</p>
                    </div>
                  </div>

                  {/* Side-by-Side Policy & Compliance Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="text-[11px] font-semibold text-slate-500">
                        POLICY & AMOUNT CHECK
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                          {formatINR(effectiveApproved)}
                        </span>
                        <span className="text-xs text-slate-500">
                          eligible payout
                        </span>
                      </div>
                      <div className="space-y-1.5 text-xs pt-1 border-t border-slate-100">
                        <div className="flex justify-between">
                          <span className="text-slate-500">Submitted</span>
                          <span className="font-mono tabular-nums font-medium text-slate-900">
                            {formatINR(selectedClaim.amount)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Flagged / Held</span>
                          <span className="font-mono tabular-nums font-medium text-amber-700">
                            {formatINR(selectedResult.flaggedAmount)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Rejected</span>
                          <span className="font-mono tabular-nums font-medium text-rose-700">
                            {formatINR(selectedResult.rejectedAmount)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="text-[11px] font-semibold text-slate-500">
                        COMPLIANCE CHECKS
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span
                          className={`text-base font-bold ${
                            selectedResult.violatedClauses.length === 0
                              ? "text-emerald-700"
                              : "text-amber-700"
                          }`}
                        >
                          {selectedResult.violatedClauses.length === 0
                            ? "All Checks Passed"
                            : selectedResult.violatedClauses
                                .map((v) => v.clauseCode)
                                .join(", ")}
                        </span>
                      </div>
                      <div className="space-y-1.5 text-xs pt-1 border-t border-slate-100">
                        <div className="flex justify-between">
                          <span className="text-slate-500">Receipt Scan</span>
                          <span
                            className={`font-medium ${
                              selectedResult.safeCheckTriggered
                                ? "text-rose-700"
                                : "text-emerald-700"
                            }`}
                          >
                            {selectedResult.safeCheckTriggered
                              ? "Unclear / Mismatch"
                              : "Legible"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Day Rule</span>
                          <span
                            className={`font-medium ${
                              selectedResult.deterministicSignals.isWeekend &&
                              !selectedClaim.preApprovalId
                                ? "text-amber-700"
                                : "text-emerald-700"
                            }`}
                          >
                            {selectedResult.deterministicSignals.dayOfWeek}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Split / Dup</span>
                          <span
                            className={`font-medium ${
                              selectedResult.splitGroupLabel ||
                              selectedResult.duplicateGroupLabel
                                ? "text-rose-700"
                                : "text-emerald-700"
                            }`}
                          >
                            {selectedResult.splitGroupLabel ||
                            selectedResult.duplicateGroupLabel
                              ? "Detected"
                              : "Clear"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Clarification Email Draft */}
                  {selectedResult.clarificationEmail && (
                    <div className="border border-slate-200 rounded-xl p-3.5 space-y-2 bg-slate-50/50">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-[#14532D]" />
                          Employee Clarification Email Draft
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyEmail}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded transition-colors"
                        >
                          {copiedEmail ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-700" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                      <input
                        type="text"
                        value={emailSubject}
                        onChange={(e) => setEmailSubject(e.target.value)}
                        aria-label="Email subject"
                        className="w-full px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded focus:outline-none focus:border-[#14532D]"
                      />
                      <textarea
                        rows={4}
                        value={emailBody}
                        onChange={(e) => setEmailBody(e.target.value)}
                        aria-label="Email body"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded leading-relaxed focus:outline-none focus:border-[#14532D]"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-3">
                  <p className="text-xs text-slate-600">
                    Click <strong>Run Audit</strong> to verify policy limits,
                    alcohol items, weekend rules, and split-billing patterns for
                    this batch.
                  </p>
                  <button
                    type="button"
                    onClick={onRunAudit}
                    disabled={isAuditing}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#166534] disabled:opacity-60 rounded-lg transition-colors"
                  >
                    {isAuditing ? "Checking Batch..." : "Run Audit Now"}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center text-xs text-slate-500 py-12">
              Select a claim from the queue to inspect.
            </div>
          )}

          {/* Bottom Approval Action Row */}
          {selectedClaim && selectedResult && (
            <div className="pt-4 mt-5 border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  onOverrideResult(
                    selectedClaim.id,
                    "Flagged for Clarification",
                    0,
                    "Flagged for investigation by reviewer"
                  )
                }
                className="text-xs font-semibold text-rose-700 hover:text-rose-800 px-3 py-2 rounded-lg hover:bg-rose-50 transition-colors whitespace-nowrap"
              >
                Flag for Investigation
              </button>
              <button
                type="button"
                onClick={() =>
                  onOverrideResult(
                    selectedClaim.id,
                    "Auto-Approved",
                    selectedClaim.amount,
                    "Confirmed and approved by finance"
                  )
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap"
              >
                Confirm & Approve Expense
              </button>
            </div>
          )}
        </div>

        {/* Pane 4: Right Context Rail (Vendor + Dark Card + Timeline + Attachment) */}
        <aside className="lg:col-span-3 bg-[#FAFBFB] p-4 space-y-4">
          {selectedClaim && (
            <>
              {/* Vendor & Department Context */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  MERCHANT & DEPARTMENT
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {selectedClaim.merchantName}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {selectedClaim.businessPurpose}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">
                      Dept History
                    </div>
                    <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                      {deptHistoryCount} past flags
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Currency</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {selectedClaim.currency} (₹)
                    </div>
                  </div>
                </div>
                {selectedResult?.deterministicSignals.splitBillingCandidateWith
                  .length ? (
                  <div className="pt-2 border-t border-slate-100 space-y-1">
                    <div className="text-[11px] font-semibold text-amber-800">
                      Linked Split Bills:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedResult.deterministicSignals.splitBillingCandidateWith.map(
                        (cand) => {
                          const id = cand.split(" ")[0];
                          if (!id) return null;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setSelectedClaimId(id)}
                              className="text-xs font-mono font-semibold text-indigo-700 underline hover:text-indigo-900"
                            >
                              {id}
                            </button>
                          );
                        }
                      )}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Corporate Expense Card */}
              <div className="bg-[#111827] text-white rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5 font-semibold tracking-wide">
                    <CreditCard className="w-3.5 h-3.5" />
                    CORPORATE EXPENSE
                  </span>
                  <span className="font-mono">{selectedClaim.employeeId}</span>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                    EMPLOYEE
                  </div>
                  <div className="text-sm font-semibold tracking-wide mt-0.5">
                    {selectedClaim.employeeName.toUpperCase()}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800 font-mono">
                  <span className="text-slate-400">
                    {selectedClaim.department}
                  </span>
                  <span className="text-emerald-400 font-semibold tabular-nums">
                    {selectedResult
                      ? `Approved ${formatINR(effectiveApproved)}`
                      : formatINR(selectedClaim.amount)}
                  </span>
                </div>
              </div>

              {/* Lifecycle Timeline */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="text-[11px] font-semibold text-slate-500">
                  LIFECYCLE TIMELINE
                </div>
                <ol className="space-y-3 text-xs">
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-slate-900">
                        Submitted
                      </div>
                      <div className="text-slate-500 font-mono">
                        {selectedClaim.expenseDate}{" "}
                        {selectedClaim.expenseTime || ""}
                      </div>
                    </div>
                  </li>
                  <li className="flex items-start gap-2.5">
                    {selectedResult ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="font-semibold text-slate-900">
                        Policy & Receipt Check
                      </div>
                      <div className="text-slate-500">
                        {selectedResult ? effectiveDecision : "Waiting for audit"}
                      </div>
                    </div>
                  </li>
                  <li className="flex items-start gap-2.5">
                    {effectiveDecision === "Auto-Approved" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          selectedResult ? "text-amber-600" : "text-slate-300"
                        }`}
                      />
                    )}
                    <div>
                      <div className="font-semibold text-slate-900">
                        Reimbursement Status
                      </div>
                      <div className="text-slate-500">
                        {effectiveDecision === "Auto-Approved"
                          ? `Payout ${formatINR(effectiveApproved)} cleared`
                          : effectiveDecision === "Rejected"
                          ? "Declined per policy"
                          : selectedResult
                          ? "Awaiting employee clarification"
                          : "Pending"}
                      </div>
                    </div>
                  </li>
                </ol>
              </div>

              {/* Receipt Attachment Preview */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-500">
                  RECEIPT ATTACHMENT
                </div>
                {selectedClaim.attachedFile?.previewUrl ? (
                  <img
                    src={selectedClaim.attachedFile.previewUrl}
                    alt={`Receipt for ${selectedClaim.merchantName}`}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-36 object-cover rounded-lg border border-slate-200"
                  />
                ) : (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 max-h-36 overflow-y-auto">
                    {renderHighlightedReceipt(selectedClaim, selectedResult)}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
