import { useEffect, useState } from "react";
import { Database, RefreshCw } from "lucide-react";
import type { AuditLogEntry } from "../types/audit.ts";

function formatINR(value: number): string {
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function AuditLogView() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/audit-logs");
      const data = await res.json();
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch {
      setLogs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLogs();
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Database className="w-5 h-5 text-emerald-600" />
            Immutable Audit Log & Evidence Vault
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Append-only server log recording every audit decision, cited policy
            ID, approved amount, and timestamp.
          </p>
        </div>
        <button
          type="button"
          onClick={loadLogs}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Log
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Loading persisted audit logs...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No audit logs recorded yet. Run a compliance audit on the Dashboard
            to append permanent audit records here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-3">Claim & Employee</th>
                  <th className="py-2.5 px-3">Decision</th>
                  <th className="py-2.5 px-3">Policy IDs</th>
                  <th className="py-2.5 px-3 text-right">Submitted</th>
                  <th className="py-2.5 px-3 text-right">Approved</th>
                  <th className="py-2.5 px-4">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((entry) => (
                  <tr key={entry.logId} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleString()}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-900">
                        {entry.employeeName} · {entry.merchantName}
                      </div>
                      <div className="font-mono text-slate-500">
                        {entry.claimId} · {entry.department}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-semibold">
                      <span
                        className={
                          entry.decision === "Auto-Approved"
                            ? "text-emerald-700"
                            : entry.decision === "Flagged for Clarification"
                            ? "text-amber-700"
                            : "text-rose-700"
                        }
                      >
                        {entry.decision}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">
                      {entry.policyIds.length > 0
                        ? entry.policyIds.join(", ")
                        : "—"}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900">
                      {formatINR(entry.submittedAmount)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {formatINR(entry.approvedAmount)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">
                      {entry.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
