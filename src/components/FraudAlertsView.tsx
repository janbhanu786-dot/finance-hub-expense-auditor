import { Activity, AlertTriangle, CopyCheck, FileWarning, Split } from "lucide-react";
import type { BatchAuditResponse, ExpenseClaim } from "../types/audit.ts";

interface FraudAlertsViewProps {
  claims: ExpenseClaim[];
  auditResponse: BatchAuditResponse | null;
  onRunAudit: () => void;
}

function formatINR(value: number): string {
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function FraudAlertsView({
  claims,
  auditResponse,
  onRunAudit,
}: FraudAlertsViewProps) {
  if (!auditResponse) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
        <Split className="w-8 h-8 text-indigo-600 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900">
          Fraud, Split-Billing & Anomaly Alerts
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Run a compliance audit to detect consecutive split bills under ₹5,000,
          duplicate receipts, claimed-vs-receipt mismatches, and statistical
          Z-score spending anomalies.
        </p>
        <button
          type="button"
          onClick={onRunAudit}
          className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
        >
          Run Compliance Audit
        </button>
      </div>
    );
  }

  const claimById = new Map(claims.map((c) => [c.id, c]));

  const splitAlerts = auditResponse.results.filter(
    (r) =>
      Boolean(r.splitGroupLabel) ||
      r.deterministicSignals.splitBillingCandidateWith.length > 0
  );
  const duplicateAlerts = auditResponse.results.filter(
    (r) =>
      Boolean(r.duplicateGroupLabel) ||
      r.deterministicSignals.duplicateCandidateWith.length > 0
  );
  const anomalyAlerts = auditResponse.results.filter((r) =>
    Boolean(r.deterministicSignals.anomalyNote)
  );
  const mismatchAndIntegrity = auditResponse.results.filter(
    (r) =>
      Boolean(r.deterministicSignals.amountMismatchNote) ||
      Boolean(r.deterministicSignals.receiptIssue)
  );

  return (
    <div className="space-y-6">
      {/* 4 Fraud Category Counters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Split-Billing Alerts
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-indigo-700 mt-1">
              {splitAlerts.length}
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Split className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Duplicate Receipts
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-rose-700 mt-1">
              {duplicateAlerts.length}
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
            <CopyCheck className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Z-Score Anomalies
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-violet-700 mt-1">
              {anomalyAlerts.length}
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center">
            <Activity className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Mismatch & Unclear
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
              {mismatchAndIntegrity.length}
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
            <FileWarning className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Detailed Alert Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <Split className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Fuzzy Split-Billing Clusters (Policy 5.3)
            </h3>
          </div>
          {splitAlerts.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">
              No split-billing clusters detected in this batch.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {splitAlerts.map((r) => {
                const c = claimById.get(r.claimId)!;
                return (
                  <div key={r.claimId} className="p-4 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">
                        {c.employeeName} · {c.merchantName}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-indigo-700">
                        {formatINR(c.amount)}
                      </span>
                    </div>
                    <div className="text-slate-500 font-mono">
                      {c.id} · {c.expenseDate} {c.expenseTime || ""} ·{" "}
                      {r.decision}
                    </div>
                    <p className="text-slate-600 pt-1">{r.reason}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-violet-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Duplicates, Mismatches & Anomalies
            </h3>
          </div>
          {duplicateAlerts.length +
            anomalyAlerts.length +
            mismatchAndIntegrity.length ===
          0 ? (
            <p className="p-6 text-xs text-slate-500">
              No duplicate receipts, amount mismatches, or statistical anomalies
              detected in this batch. Switch to the Anomaly, Duplicate &
              Mismatch Suite on the Dashboard to test them.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {[...duplicateAlerts, ...anomalyAlerts, ...mismatchAndIntegrity]
                .filter(
                  (v, idx, arr) =>
                    arr.findIndex((x) => x.claimId === v.claimId) === idx
                )
                .map((r) => {
                  const c = claimById.get(r.claimId)!;
                  return (
                    <div key={r.claimId} className="p-4 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {c.employeeName} · {c.merchantName}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-rose-700">
                          {formatINR(c.amount)}
                        </span>
                      </div>
                      <div className="text-slate-500 font-mono">
                        {c.id} · {r.decision}
                      </div>
                      <p className="text-slate-600 pt-1">
                        {r.deterministicSignals.anomalyNote ||
                          r.deterministicSignals.amountMismatchNote ||
                          r.deterministicSignals.receiptIssue ||
                          r.reason}
                      </p>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
