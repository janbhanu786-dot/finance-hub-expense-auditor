import { useMemo } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  IndianRupee,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type {
  AuditedClaimResult,
  BatchAuditResponse,
  ExpenseClaim,
} from "../types/audit.ts";

interface OverviewDashboardProps {
  claims: ExpenseClaim[];
  auditResponse: BatchAuditResponse | null;
  onRunAudit: () => void;
  onGoToExpenses: () => void;
}

function formatINR(value: number): string {
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function OverviewDashboard({
  claims,
  auditResponse,
  onRunAudit,
  onGoToExpenses,
}: OverviewDashboardProps) {
  const resultsByClaimId = useMemo(() => {
    const map = new Map<string, AuditedClaimResult>();
    if (auditResponse) {
      for (const r of auditResponse.results) {
        map.set(r.claimId, r);
      }
    }
    return map;
  }, [auditResponse]);

  const totals = useMemo(() => {
    const submitted = claims.reduce((s, c) => s + c.amount, 0);
    if (!auditResponse) {
      return { submitted, approved: null, flagged: null, rejected: null };
    }
    let approved = 0;
    let flagged = 0;
    let rejected = 0;

    for (const c of claims) {
      const res = resultsByClaimId.get(c.id);
      if (!res) continue;
      if (res.manualOverride) {
        if (res.manualOverride.decision === "Auto-Approved") {
          approved += res.manualOverride.approvedAmount;
          rejected += Math.max(0, c.amount - res.manualOverride.approvedAmount);
        } else if (res.manualOverride.decision === "Flagged for Clarification") {
          flagged += c.amount;
        } else {
          rejected += c.amount;
        }
      } else {
        approved += res.approvedAmount;
        flagged += res.flaggedAmount;
        rejected += res.rejectedAmount;
      }
    }
    return { submitted, approved, flagged, rejected };
  }, [claims, auditResponse, resultsByClaimId]);

  return (
    <div className="space-y-6">
      {/* 4 Colorful KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Total Submitted ({claims.length} bills)
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {formatINR(totals.submitted)}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <IndianRupee className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Auto-Approved
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
              {totals.approved !== null ? formatINR(totals.approved) : "—"}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Flagged for Clarification
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1.5">
              {totals.flagged !== null ? formatINR(totals.flagged) : "—"}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">Rejected</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-rose-700 mt-1.5">
              {totals.rejected !== null ? formatINR(totals.rejected) : "—"}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-rose-50 text-rose-700 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Audit Summary Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Line-Item Compliance Summary
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {auditResponse
                ? auditResponse.summaryNote
                : "Run an audit to populate approved amounts and policy findings."}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!auditResponse && (
              <button
                type="button"
                onClick={onRunAudit}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors"
              >
                Run Audit
              </button>
            )}
            <button
              type="button"
              onClick={onGoToExpenses}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
            >
              Open Expense Queue
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Merchant & Category</th>
                <th className="py-2.5 px-3 text-right">Submitted</th>
                <th className="py-2.5 px-3 text-right">Approved</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {claims.map((c) => {
                const res = resultsByClaimId.get(c.id);
                const decision = res?.manualOverride?.decision ?? res?.decision;
                const approved =
                  res?.manualOverride?.approvedAmount ?? res?.approvedAmount;
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">
                        {c.employeeName}
                      </div>
                      <div className="font-mono text-slate-500">
                        {c.id} · {c.department}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {c.expenseDate}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-900">
                        {c.merchantName}
                      </div>
                      <div className="text-slate-500">{c.merchantCategory}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900">
                      {formatINR(c.amount)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {res ? formatINR(approved ?? 0) : "—"}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {res ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          {decision === "Auto-Approved" && (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              <span className="text-emerald-700">
                                Auto-Approved
                              </span>
                            </>
                          )}
                          {decision === "Flagged for Clarification" && (
                            <>
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              <span className="text-amber-700">
                                Flagged for Clarification
                              </span>
                            </>
                          )}
                          {decision === "Rejected" && (
                            <>
                              <XCircle className="w-3.5 h-3.5 text-rose-600" />
                              <span className="text-rose-700">Rejected</span>
                            </>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400">Pending</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-md">
                      {res?.reason ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
