import { useState } from "react";
import { Search, ShieldCheck } from "lucide-react";
import {
  COMPANY_POLICY_RULES,
  POLICY_LIMITS,
} from "../data/policyAndSamples.ts";

export function PoliciesView() {
  const [query, setQuery] = useState("");

  const filtered = COMPANY_POLICY_RULES.filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      c.code.toLowerCase().includes(q) ||
      c.title.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      c.fullText.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Corporate Expense Reimbursement Policy
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Official spending caps, prohibited categories, weekend approval
            rules, and split-billing controls applied to every reimbursement
            claim.
          </p>
        </div>
        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search policy rules..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-700"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        {POLICY_LIMITS.map((t) => (
          <div key={t.label} className="p-4">
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              ₹{t.amount.toLocaleString("en-IN")}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">{t.unit}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((clause) => (
          <article
            key={clause.id}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-2"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-mono font-semibold text-emerald-800">
                {clause.code} · {clause.category}
              </span>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {clause.limitLabel}
              </span>
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              {clause.title}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {clause.fullText}
            </p>
          </article>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3 text-xs text-slate-600">
        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-slate-900">
            Receipt Verification Standard:{" "}
          </span>
          Unclear, faded, or mismatched receipts are never auto-approved. They
          are held at ₹0 payout and sent to the employee for clarification.
        </div>
      </div>
    </div>
  );
}
