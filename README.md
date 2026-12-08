# Finance Hub · Corporate Expense Reimbursement Auditor

**Live Demo:** [https://finance-hub-expense-auditor.onrender.com](https://finance-hub-expense-auditor.onrender.com)

An automated corporate expense auditing and spend compliance platform built for Accounts Payable associates and internal audit executives. It ingests employee expense claims and receipts, enforces company travel and meal policies, detects split-billing and duplicate patterns, drafts policy-cited clarification emails, and maintains an append-only audit log.

---

## End-to-End Workflow

1. **Claim & Receipt Intake**:
   - Accounts payable teams load sample claim batches or submit new claims via **+ New Expense** (`employeeId`, `department`, `expenseDate`, `merchantName`, `merchantCategory`, `amount`, `businessPurpose`, and `.txt`, `.pdf`, `.png`, or `.jpg` receipts).
   - Attached receipts can be parsed into structured line items, taxes, and totals via `POST /api/extract-receipt`, automatically checking for claimed-vs-receipt total mismatches.
2. **Deterministic Policy & Fraud Engine (`server/policyAndFraud.ts`)**:
   - **Per Diem & Category Caps**: Food (`₹1,000/day` with partial approval on clean excess), Taxi (`₹2,000/day`), and Hotel (`₹5,000/day`).
   - **Prohibited Categories**: Alcohol and bar bills trigger immediate `Rejected` decisions (`Policy 4.2`).
   - **Weekend Controls**: Saturday and Sunday expenses without a valid manager Pre-Approval ID are flagged (`Policy 3.1`).
   - **Split-Billing & Duplicate Detection**: Uses fuzzy merchant name normalization (e.g., `Spice Garden`, `Spice Garden Restro`, `Spice Garden Pvt Ltd`) within a 24-hour window to catch consecutive bills just below the `₹5,000` approval threshold (`Policy 5.3`), alongside duplicate invoice detection.
   - **Anomaly Scoring**: Flags statistical Z-score spending outliers against historical employee baselines.
3. **Decisioning & Clarification Drafting (`server/auditAgent.ts`)**:
   - Evaluates each line item as **Auto-Approved**, **Flagged for Clarification**, or **Rejected** with exact approved/flagged/rejected INR breakdowns and violated policy references.
   - Drafts an editable, empathetic clarification email to the employee citing the exact policy paragraph breached.
4. **Reporting, Department Insights & Audit Trail**:
   - **Expenses**: Four-pane review workspace (`All Spend`, `Pending Review`, `Flagged Claims`, `Split & Alerts`, `Rejected`, plus `Audit History Log`) with manual reviewer overrides.
   - **Dashboard**: Executive KPI totals (`Total Submitted`, `Auto-Approved`, `Flagged for Clarification`, `Rejected`), line-item compliance audit table, and CSV export.
   - **Insights**: Split/anomaly alerts and historical department violation rates across **Sales**, **Marketing**, **HR**, and **Engineering**.
   - **Immutable Audit Log**: Every audit run appends timestamped records to `data/audit_logs.json`.

---

## Policy Rules Covered

| Policy Code | Rule | Threshold / Action |
| :--- | :--- | :--- |
| `Policy 1.1` (`POL-01`) | Hotel Stay Limit | Max `₹5,000/day` |
| `Policy 1.2` (`POL-02`) | Taxi & Local Travel Limit | Max `₹2,000/day` |
| `Policy 2.1` (`POL-03`) | Daily Food Allowance | Max `₹1,000/day` (clean excess yields partial approval) |
| `Policy 3.1` (`POL-04`) | Weekend Meals & Travel | Saturday/Sunday bills require a Pre-Approval ID |
| `Policy 4.2` (`POL-05`) | Alcohol Not Allowed | Strictly prohibited (`₹0` approved, `Rejected`) |
| `Policy 5.3` (`POL-06`) | Split Billing & Duplicates | Consecutive bills `< ₹5,000` at similar merchants within 24h |
| `Policy 6.1` (`POL-07`) | Receipt Integrity & Safe Failure | Missing, unreadable, or mismatched receipts hold safely at `₹0` |

---

## Project Structure

```text
├── server.ts                    # Express server, API routes, Vite dev/prod serving
├── server/
│   ├── policyAndFraud.ts        # Deterministic policy rules, fuzzy split-bill & Z-score engine
│   ├── auditAgent.ts            # Receipt extraction, batch auditing, and email drafting
│   └── auditLogStore.ts         # Append-only persistence in data/audit_logs.json
├── src/
│   ├── App.tsx                  # Top navigation, state persistence, CSV export
│   ├── components/
│   │   ├── ExpensesHub.tsx      # 4-pane expense review & approval workspace
│   │   ├── OverviewDashboard.tsx # KPI totals & compliance audit table
│   │   ├── FraudAlertsView.tsx  # Split-billing, duplicate, and anomaly alerts
│   │   ├── DepartmentPatterns.tsx # Historical department violation analytics
│   │   ├── ClaimIntake.tsx      # New expense form & receipt file upload/extraction
│   │   ├── PoliciesView.tsx   # Searchable corporate policy reference
│   │   └── AuditLogView.tsx     # Server-side audit history log viewer
│   ├── data/policyAndSamples.ts # Policy definitions, sample batches, historical baselines
│   └── types/audit.ts           # Shared TypeScript interfaces
└── public/samples/              # Sample receipt asset for intake testing
```

---

## How to Run Locally

### Prerequisites
- **Node.js v22+**

### Setup Steps
1. Clone the repository and install dependencies:
   ```bash
   git clone https://github.com/janbhanu786-dot/finance-hub-expense-auditor.git
   cd finance-hub-expense-auditor
   npm install
   ```
2. Create a `.env` file in the project root (based on `.env.example`):
   ```env
   GEMINI_API_KEY="your_api_key_here"
   APP_URL="http://localhost:3000"
   ```
3. Start the development server:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000` in your browser and click **Run Audit**.

### Production Build
```bash
npm run build
npm start
```

---

## How It Was Tested & Safe Failure Case

- **Automated 10-Case Test Suite (`GET /api/run-tests`)**: Verifies all core rules (`10/10` passing), including valid taxi (`₹500`) and food (`₹800`) claims, partial food approval (`₹1,500` -> `₹1,000` approved / `₹500` rejected), alcohol rejection (`₹2,000`), unapproved Sunday meal flagging, 3-bill fuzzy split-billing (`₹4,900 + ₹4,850 + ₹4,950`), duplicate invoices, and Z-score spending anomalies.
- **End-to-End Batch Verification**: Tested with both built-in sample batches (`December Enterprise Claims — Full Audit Suite` and `Anomaly, Duplicate & Mismatch Suite`) as well as uploaded `.png` and `.txt` receipts in **+ New Expense**.
- **Safe Failure Case (`CLM-110` & `CLM-205`)**: When an employee submits a faded/corrupted receipt (`CLM-110`: `"Faded print... unreadable item... total ???"`) or a receipt whose extracted total does not match the claimed amount (`CLM-205`), the auditor never guesses missing amounts or auto-approves funds. It holds the approved payout safely at `₹0`, flags the claim as **Flagged for Clarification** under `Policy 6.1 (POL-07)`, and drafts a polite email asking the employee for a clear receipt.
