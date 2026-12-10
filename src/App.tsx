import { useEffect, useState } from "react";
import { Download, Loader2, Play, ShieldCheck } from "lucide-react";
import { SAMPLE_BATCHES } from "./data/policyAndSamples.ts";
import type {
  AuditDecision,
  BatchAuditResponse,
  ExpenseClaim,
} from "./types/audit.ts";
import { ExpensesHub } from "./components/ExpensesHub.tsx";
import { OverviewDashboard } from "./components/OverviewDashboard.tsx";
import { ClaimIntake } from "./components/ClaimIntake.tsx";
import { FraudAlertsView } from "./components/FraudAlertsView.tsx";
import { DepartmentPatterns } from "./components/DepartmentPatterns.tsx";
import { AuditLogView } from "./components/AuditLogView.tsx";
import { PoliciesView } from "./components/PoliciesView.tsx";

type ActiveTab =
  | "dashboard"
  | "expenses"
  | "insights"
  | "policies"
  | "new-expense"
  | "audit-log";

const STORAGE_KEY = "finance_hub_expense_auditor_v4";

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("expenses");
  const [selectedBatchId, setSelectedBatchId] = useState<string>(
    SAMPLE_BATCHES[0].id
  );
  const [claims, setClaims] = useState<ExpenseClaim[]>(SAMPLE_BATCHES[0].claims);
  const [auditResponse, setAuditResponse] = useState<BatchAuditResponse | null>(
    null
  );
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          selectedBatchId?: string;
          claims?: ExpenseClaim[];
          auditResponse?: BatchAuditResponse | null;
        };
        if (parsed.claims && parsed.claims.length > 0) {
          setSelectedBatchId(parsed.selectedBatchId || SAMPLE_BATCHES[0].id);
          setClaims(parsed.claims);
          setAuditResponse(parsed.auditResponse ?? null);
        }
      }
    } catch {
      // Ignore saved state errors
    }
  }, []);

  useEffect(() => {
    try {
      const serializableClaims = claims.map((c) => ({
        ...c,
        attachedFile: c.attachedFile
          ? { ...c.attachedFile, base64Data: "" }
          : undefined,
      }));
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          selectedBatchId,
          claims: serializableClaims,
          auditResponse,
        })
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [selectedBatchId, claims, auditResponse]);

  const handleSelectBatch = (batchId: string) => {
    const batch = SAMPLE_BATCHES.find((b) => b.id === batchId);
    if (!batch) return;
    setSelectedBatchId(batch.id);
    setClaims(batch.claims);
    setAuditResponse(null);
    setAuditError(null);
  };

  const handleAddClaim = (claim: ExpenseClaim) => {
    setClaims((prev) => [claim, ...prev]);
    setSelectedBatchId("custom-queue");
    setAuditResponse(null);
    setAuditError(null);
    setActiveTab("expenses");
  };

  const handleRemoveClaim = (claimId: string) => {
    setClaims((prev) => prev.filter((c) => c.id !== claimId));
    setAuditResponse(null);
  };

  const runAudit = async () => {
    if (claims.length === 0 || isAuditing) return;
    setIsAuditing(true);
    setAuditError(null);
    if (activeTab === "new-expense") {
      setActiveTab("expenses");
    }

    const currentBatch = SAMPLE_BATCHES.find((b) => b.id === selectedBatchId);
    const batchName =
      currentBatch?.name || `Custom Expense Batch (${claims.length} Claims)`;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 65000);

    try {
      const response = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          batchId: selectedBatchId,
          batchName,
          claims,
        }),
      });

      const data = (await response.json()) as
        | BatchAuditResponse
        | { error?: string };

      if (!response.ok || "error" in data) {
        const errMsg =
          "error" in data && data.error
            ? data.error
            : `Audit request failed (status ${response.status}).`;
        throw new Error(errMsg);
      }

      setAuditResponse(data as BatchAuditResponse);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setAuditError(
          "The audit request timed out. Please wait a moment and click Run Audit again."
        );
      } else {
        setAuditError(
          err instanceof Error
            ? err.message
            : "Unable to complete the expense audit."
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsAuditing(false);
    }
  };

  const runRulesAudit = async () => {
    if (claims.length === 0 || isAuditing) return;
    setIsAuditing(true);
    setAuditError(null);

    const currentBatch = SAMPLE_BATCHES.find((b) => b.id === selectedBatchId);
    const batchName =
      currentBatch?.name || `Custom Expense Batch (${claims.length} Claims)`;

    try {
      const response = await fetch("/api/audit-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId: selectedBatchId,
          batchName,
          claims,
        }),
      });
      const data = (await response.json()) as
        | BatchAuditResponse
        | { error?: string };
      if (!response.ok || "error" in data) {
        const errMsg =
          "error" in data && data.error
            ? data.error
            : `Rules audit failed (status ${response.status}).`;
        throw new Error(errMsg);
      }
      setAuditResponse(data as BatchAuditResponse);
    } catch (err: unknown) {
      setAuditError(
        err instanceof Error
          ? err.message
          : "Unable to complete the deterministic rules audit."
      );
    } finally {
      setIsAuditing(false);
    }
  };

  const handleOverrideResult = (
    claimId: string,
    decision: AuditDecision,
    approvedAmount: number,
    note: string
  ) => {
    setAuditResponse((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        results: prev.results.map((r) =>
          r.claimId === claimId
            ? {
                ...r,
                manualOverride: {
                  decision,
                  approvedAmount,
                  note,
                  overriddenAt: new Date().toISOString(),
                },
              }
            : r
        ),
      };
    });
  };

  const handleExportCsv = () => {
    const resultMap = new Map(
      (auditResponse?.results ?? []).map((r) => [r.claimId, r])
    );
    const headers = [
      "Claim ID",
      "Employee",
      "Department",
      "Date",
      "Merchant",
      "Category",
      "Submitted INR",
      "Approved INR",
      "Status",
      "Policy Rules",
      "Reason",
    ];
    const escapeCsv = (val: string | number) =>
      `"${String(val ?? "").replace(/"/g, '""')}"`;

    const rows = claims.map((c) => {
      const res = resultMap.get(c.id);
      const decision = res?.manualOverride?.decision ?? res?.decision ?? "Pending";
      const approved =
        res?.manualOverride?.approvedAmount ?? res?.approvedAmount ?? 0;
      const clauses = (res?.violatedClauses ?? [])
        .map((v) => `${v.clauseCode} ${v.clauseTitle}`)
        .join("; ");
      return [
        c.id,
        c.employeeName,
        c.department,
        c.expenseDate,
        c.merchantName,
        c.merchantCategory,
        c.amount,
        approved,
        decision,
        clauses,
        res?.reason ?? "",
      ]
        .map(escapeCsv)
        .join(",");
    });

    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `finance-hub-audit-${selectedBatchId}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#F3F5F4] text-slate-900 flex flex-col">
      {/* Top Navigation Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-8 min-w-0">
            <a
              href="#expenses"
              onClick={(e) => {
                e.preventDefault();
                setActiveTab("expenses");
              }}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
            >
              <div className="w-7 h-7 rounded-md bg-[#14532D] text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span className="font-display text-base font-bold tracking-tight text-slate-900">
                Finance Hub
              </span>
            </a>

            <nav
              aria-label="Primary"
              className="hidden md:flex items-center gap-6 text-sm font-medium"
            >
              {(
                [
                  { id: "dashboard", label: "Dashboard" },
                  { id: "expenses", label: "Expenses" },
                  { id: "insights", label: "Insights" },
                  { id: "policies", label: "Policies" },
                ] as const
              ).map((item) => {
                const isActive =
                  activeTab === item.id ||
                  (item.id === "expenses" &&
                    (activeTab === "new-expense" || activeTab === "audit-log"));
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? "text-[#14532D] border-[#14532D] font-semibold"
                        : "text-slate-500 border-transparent hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!auditResponse}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
            <button
              type="button"
              onClick={runAudit}
              disabled={isAuditing || claims.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#166534] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isAuditing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Auditing...
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Run Audit
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Nav */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium">
          {(
            [
              { id: "dashboard", label: "Dashboard" },
              { id: "expenses", label: "Expenses" },
              { id: "insights", label: "Insights" },
              { id: "policies", label: "Policies" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-1 whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? "text-[#14532D] font-semibold"
                  : "text-slate-600"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-5">
        {activeTab === "expenses" && (
          <ExpensesHub
            batches={SAMPLE_BATCHES}
            selectedBatchId={selectedBatchId}
            onSelectBatch={handleSelectBatch}
            claims={claims}
            auditResponse={auditResponse}
            isAuditing={isAuditing}
            auditError={auditError}
            onRunAudit={runAudit}
            onRunRulesAudit={runRulesAudit}
            onOpenNewExpense={() => setActiveTab("new-expense")}
            onOpenAuditLog={() => setActiveTab("audit-log")}
            onOverrideResult={handleOverrideResult}
          />
        )}

        {activeTab === "dashboard" && (
          <OverviewDashboard
            claims={claims}
            auditResponse={auditResponse}
            onRunAudit={runAudit}
            onGoToExpenses={() => setActiveTab("expenses")}
          />
        )}

        {activeTab === "insights" && (
          <div className="space-y-6">
            <FraudAlertsView
              claims={claims}
              auditResponse={auditResponse}
              onRunAudit={runAudit}
            />
            <DepartmentPatterns claims={claims} auditResponse={auditResponse} />
          </div>
        )}

        {activeTab === "policies" && <PoliciesView />}

        {activeTab === "new-expense" && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setActiveTab("expenses")}
              className="text-xs font-semibold text-[#14532D] hover:underline"
            >
              ← Back to Expense Queue
            </button>
            <ClaimIntake
              claims={claims}
              onAddClaim={handleAddClaim}
              onRemoveClaim={handleRemoveClaim}
              onRunAuditFromIntake={runAudit}
            />
          </div>
        )}

        {activeTab === "audit-log" && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setActiveTab("expenses")}
              className="text-xs font-semibold text-[#14532D] hover:underline"
            >
              ← Back to Expense Queue
            </button>
            <AuditLogView />
          </div>
        )}
      </main>
    </div>
  );
}
