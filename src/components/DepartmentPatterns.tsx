import { useMemo } from "react";
import {
  HISTORICAL_DEPARTMENT_TOTAL_CLAIMS,
  HISTORICAL_VIOLATION_RECORDS,
} from "../data/policyAndSamples.ts";
import type {
  BatchAuditResponse,
  Department,
  DepartmentPatternInsight,
  ExpenseClaim,
} from "../types/audit.ts";

interface DepartmentPatternsProps {
  claims: ExpenseClaim[];
  auditResponse: BatchAuditResponse | null;
}

const DEPARTMENTS: Department[] = ["Sales", "Marketing", "HR", "Engineering"];

const DEPT_COLORS: Record<Department, string> = {
  Sales: "bg-rose-600",
  Marketing: "bg-amber-500",
  Engineering: "bg-indigo-600",
  HR: "bg-emerald-600",
};

function formatINR(value: number): string {
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function DepartmentPatterns({
  claims,
  auditResponse,
}: DepartmentPatternsProps) {
  const departmentRows = useMemo<DepartmentPatternInsight[]>(() => {
    if (auditResponse?.departmentInsights?.length) {
      return auditResponse.departmentInsights;
    }

    return DEPARTMENTS.map((dept) => {
      const hist = HISTORICAL_VIOLATION_RECORDS.filter(
        (r) => r.department === dept
      );
      const sum = hist.reduce((s, r) => s + r.amount, 0);
      const totalClaims = HISTORICAL_DEPARTMENT_TOTAL_CLAIMS[dept];
      const rate = Number(((hist.length / Math.max(1, totalClaims)) * 100).toFixed(1));
      return {
        department: dept,
        historicalClaims: totalClaims,
        historicalViolations: hist.length,
        currentBatchViolations: 0,
        violationRatePct: rate,
        totalRejectedOrFlaggedAmount: Number(sum.toFixed(2)),
        commonIssue: hist[0]?.issue ?? "None",
        note: `${hist.length} violations across ${totalClaims} claims (${rate}% violation rate).`,
      };
    });
  }, [auditResponse]);

  const maxAmount = useMemo(
    () =>
      Math.max(
        1,
        ...departmentRows.map((d) => d.totalRejectedOrFlaggedAmount)
      ),
    [departmentRows]
  );

  const repeatEmployees = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        employeeName: string;
        department: Department;
        count: number;
        totalAmount: number;
        clauses: Set<string>;
      }
    >();

    for (const h of HISTORICAL_VIOLATION_RECORDS) {
      const entry = map.get(h.employeeId) ?? {
        employeeId: h.employeeId,
        employeeName: h.employeeName,
        department: h.department,
        count: 0,
        totalAmount: 0,
        clauses: new Set<string>(),
      };
      entry.count += 1;
      entry.totalAmount += h.amount;
      entry.clauses.add(h.clauseCode);
      map.set(h.employeeId, entry);
    }

    if (auditResponse) {
      const claimById = new Map(claims.map((c) => [c.id, c]));
      for (const res of auditResponse.results) {
        const decision = res.manualOverride?.decision ?? res.decision;
        if (decision === "Auto-Approved" && res.rejectedAmount === 0) continue;
        const claim = claimById.get(res.claimId);
        if (!claim) continue;
        const entry = map.get(claim.employeeId) ?? {
          employeeId: claim.employeeId,
          employeeName: claim.employeeName,
          department: claim.department,
          count: 0,
          totalAmount: 0,
          clauses: new Set<string>(),
        };
        entry.count += 1;
        entry.totalAmount += res.flaggedAmount + res.rejectedAmount;
        for (const vc of res.violatedClauses) {
          entry.clauses.add(vc.clauseCode);
        }
        map.set(claim.employeeId, entry);
      }
    }

    return Array.from(map.values())
      .filter((e) => e.count >= 2)
      .sort((a, b) => b.count - a.count || b.totalAmount - a.totalAmount);
  }, [auditResponse, claims]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Department Violation Rate & Pattern Analytics
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Compares normalized violation rates (violations / total claims) across
            Sales, Marketing, Engineering, and HR.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          {auditResponse
            ? `Updated with ${auditResponse.batchName}`
            : "Baseline: 360 Historical Claims"}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Violation Exposure by Department
          </h3>
          <div className="space-y-4">
            {departmentRows
              .slice()
              .sort(
                (a, b) =>
                  b.totalRejectedOrFlaggedAmount -
                  a.totalRejectedOrFlaggedAmount
              )
              .map((row) => {
                const pct = Math.round(
                  (row.totalRejectedOrFlaggedAmount / maxAmount) * 100
                );

                return (
                  <div key={row.department} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">
                        {row.department}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {formatINR(row.totalRejectedOrFlaggedAmount)} ·{" "}
                        {row.violationRatePct}% rate
                      </span>
                    </div>
                    <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          DEPT_COLORS[row.department]
                        }`}
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>
                    <div className="text-xs text-slate-500">
                      Primary pattern: {row.commonIssue}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Department Compliance Matrix
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                  <th className="py-2.5 px-4">Department</th>
                  <th className="py-2.5 px-3 text-right">Hist. Breaches</th>
                  <th className="py-2.5 px-3 text-right">Current</th>
                  <th className="py-2.5 px-3 text-right">Rate %</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {departmentRows.map((row) => (
                  <tr key={row.department} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                      {row.department}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                      {row.historicalViolations} / {row.historicalClaims}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-amber-700">
                      {row.currentBatchViolations}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-indigo-700">
                      {row.violationRatePct}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatINR(row.totalRejectedOrFlaggedAmount)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 leading-relaxed">
                      {row.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Repeat Policy Violation Watchlist (2+ Incidents)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3 text-right">Incidents</th>
                <th className="py-2.5 px-3 text-right">Total Exposure</th>
                <th className="py-2.5 px-4">Policies Cited</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {repeatEmployees.map((emp) => (
                <tr key={emp.employeeId} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <span className="font-medium text-slate-900">
                      {emp.employeeName}
                    </span>
                    <span className="text-slate-400 mx-1.5" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-slate-500">
                      {emp.employeeId}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-slate-700">{emp.department}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-rose-700">
                    {emp.count}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatINR(emp.totalAmount)}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600">
                    {Array.from(emp.clauses).join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
