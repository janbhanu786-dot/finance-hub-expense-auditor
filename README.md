# Finance Hub · Corporate Expense Reimbursement Auditor

A corporate expense auditing and spend management platform for accounts payable associates and internal audit teams. It streamlines receipt processing, verifies company expense policies, detects split billing, duplicate submissions, and spending anomalies, drafts polite employee clarification emails, and records immutable audit logs.

## Modules & Features

1. **Expenses Workspace**: Four-pane expense review hub featuring queue filters (`All Spend`, `Pending Review`, `Flagged Claims`, `Vendors`, `Audit History Log`), claim queue list, detailed policy & compliance verification cards, editable employee clarification email drafts, and a vendor/cardholder lifecycle & receipt rail.
2. **Dashboard**: Executive KPI summary (`Total Submitted`, `Auto-Approved`, `Flagged for Clarification`, `Rejected`) and a filterable line-item compliance table with CSV export.
3. **Insights**:
   - **Split & Anomaly Alerts**: Detects consecutive split bills below the `₹5,000` approval threshold using fuzzy merchant matching, duplicate receipts, and statistical Z-score anomalies against employee baselines.
   - **Department Patterns**: Tracks normalized violation rates (`violations / total claims`) and repeat offenders across **Sales**, **Marketing**, **HR**, and **Engineering**.
4. **Policies**: Searchable corporate expense policy reference (`POL-01` through `POL-07`) covering per diem limits, alcohol prohibition, weekend pre-approval rules, split-billing thresholds, and unreadable receipt safeguards.
5. **New Expense Intake**: Validated expense submission form supporting `.txt`, `.pdf`, `.png`, and `.jpg` receipts with structured extraction and claimed-vs-receipt total mismatch checking.
6. **Immutable Audit Log**: Append-only server log (`data/audit_logs.json`) storing timestamped decisions, policy IDs, and approved amounts.

## How to Run Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables in `.env` (see `.env.example`).
3. Start the application:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000` in your browser.

## Safe Failure Handling

- **Unreadable or Missing Receipts**: When an employee submits a faded, corrupted, or missing receipt (`CLM-110`), the system never guesses values or auto-approves payouts; it holds the approved amount at `₹0`, sets the status to `Flagged for Clarification` under `Policy 6.1 (POL-07)`, and drafts a polite email requesting a clear document.
- **Automated Policy Verification**: Policy rules and edge cases can also be verified via `GET /api/run-tests`.
