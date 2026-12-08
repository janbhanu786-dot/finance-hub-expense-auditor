import { useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  AttachedReceiptFile,
  Department,
  ExpenseClaim,
  ExtractedReceiptData,
} from "../types/audit.ts";

interface ClaimIntakeProps {
  claims: ExpenseClaim[];
  onAddClaim: (claim: ExpenseClaim) => void;
  onRemoveClaim: (claimId: string) => void;
  onRunAuditFromIntake: () => void;
}

const DEPARTMENTS: Department[] = ["Sales", "Marketing", "HR", "Engineering"];
const CATEGORIES = ["Food", "Hotel", "Taxi", "Client Dinner", "Alcohol"];
const SAMPLE_RECEIPT_PHOTO_PATH = "/samples/sample-receipt.png";

function formatINR(value: number): string {
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function ClaimIntake({
  claims,
  onAddClaim,
  onRemoveClaim,
  onRunAuditFromIntake,
}: ClaimIntakeProps) {
  const [employeeId, setEmployeeId] = useState("EMP-101");
  const [employeeName, setEmployeeName] = useState("Aarav Sharma");
  const [employeeEmail, setEmployeeEmail] = useState("aarav.s@company.com");
  const [department, setDepartment] = useState<Department>("Sales");
  const [expenseDate, setExpenseDate] = useState("2026-12-05");
  const [expenseTime, setExpenseTime] = useState("19:19");
  const [merchantName, setMerchantName] = useState("ABC Restaurant");
  const [merchantCategory, setMerchantCategory] = useState("Food");
  const [amount, setAmount] = useState("1450");
  const [preApprovalId, setPreApprovalId] = useState("");
  const [businessPurpose, setBusinessPurpose] = useState("Client dinner meeting");
  const [receiptText, setReceiptText] = useState(
    "ABC RESTAURANT\nDate: 2026-12-05 19:19\n1x Lunch Platter ......... ₹900\n1x Beer .................. ₹400\nTotal: ₹1,300"
  );
  const [attachedFile, setAttachedFile] = useState<
    AttachedReceiptFile | undefined
  >(undefined);
  const [extractedData, setExtractedData] =
    useState<ExtractedReceiptData | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    setExtractError(null);
    setExtractedData(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      setExtractError("File must be under 4 MB.");
      return;
    }

    if (file.type === "text/plain" || file.name.endsWith(".txt")) {
      const text = await file.text();
      setReceiptText(text);
      setAttachedFile(undefined);
      return;
    }

    const supported = [
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
    ];
    if (!supported.includes(file.type)) {
      setExtractError("Please upload a .txt, .pdf, .png, or .jpg receipt.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64Data = result.split(",")[1] ?? "";
      setAttachedFile({
        fileName: file.name,
        mimeType: file.type,
        base64Data,
        previewUrl: file.type.startsWith("image/") ? result : undefined,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleLoadSampleReceiptPhoto = async () => {
    setExtractError(null);
    setExtractedData(null);
    try {
      const res = await fetch(SAMPLE_RECEIPT_PHOTO_PATH);
      const blob = await res.blob();
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const base64Data = result.split(",")[1] ?? "";
        setAttachedFile({
          fileName: "rincon_mexicano_receipt.png",
          mimeType: blob.type || "image/png",
          base64Data,
          previewUrl: SAMPLE_RECEIPT_PHOTO_PATH,
        });
        setMerchantName("Rincon Mexicano");
        setReceiptText("");
      };
      reader.readAsDataURL(blob);
    } catch {
      setExtractError("Could not load sample receipt photo.");
    }
  };

  const handleExtractReceipt = async () => {
    setIsExtracting(true);
    setExtractError(null);
    try {
      const res = await fetch("/api/extract-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptText,
          mimeType: attachedFile?.mimeType,
          base64Data: attachedFile?.base64Data,
          claimedAmount: Number(amount) || 0,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Extraction failed.");
      }
      setExtractedData(data as ExtractedReceiptData);
      if (data.merchant && data.merchant !== "Unknown") {
        setMerchantName(data.merchant);
      }
    } catch (err: unknown) {
      setExtractError(
        err instanceof Error ? err.message : "Could not extract receipt data."
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const numericAmount = Number(amount);
    if (!employeeId.trim()) {
      setFormError("Employee ID is required.");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError("Expense amount must be greater than ₹0.");
      return;
    }

    const idNum = 500 + claims.length + Math.floor(Math.random() * 400);
    const newClaim: ExpenseClaim = {
      id: `CLM-${idNum}`,
      employeeId: employeeId.trim(),
      employeeName: employeeName.trim(),
      employeeEmail: employeeEmail.trim(),
      department,
      expenseDate,
      expenseTime,
      merchantName: merchantName.trim(),
      merchantCategory,
      amount: numericAmount,
      currency: "INR",
      preApprovalId: preApprovalId.trim() || undefined,
      businessPurpose: businessPurpose.trim(),
      receiptText: receiptText.trim(),
      attachedFile,
      extractedReceipt: extractedData ?? undefined,
    };

    onAddClaim(newClaim);
    setAttachedFile(undefined);
    setExtractedData(null);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Claim Details Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="border-b border-slate-100 pb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                New Expense Claim
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Validated input form with receipt extraction and mismatch
                checking.
              </p>
            </div>
            <span className="text-xs font-mono text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-md border border-indigo-100">
              INR (₹)
            </span>
          </div>

          {formError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee ID *
              </label>
              <input
                type="text"
                required
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee Name *
              </label>
              <input
                type="text"
                required
                value={employeeName}
                onChange={(e) => setEmployeeName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee Email *
              </label>
              <input
                type="email"
                required
                value={employeeEmail}
                onChange={(e) => setEmployeeEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Department
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value as Department)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-emerald-600"
              >
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Expense Date *
              </label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Time
              </label>
              <input
                type="time"
                value={expenseTime}
                onChange={(e) => setExpenseTime(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Merchant Name *
              </label>
              <input
                type="text"
                required
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Category *
              </label>
              <select
                value={merchantCategory}
                onChange={(e) => setMerchantCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-emerald-600"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Claimed Amount (₹) *
              </label>
              <input
                type="number"
                step="1"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Manager Approval ID
              </label>
              <input
                type="text"
                placeholder="e.g. MGR-204"
                value={preApprovalId}
                onChange={(e) => setPreApprovalId(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Business Purpose *
            </label>
            <input
              type="text"
              required
              value={businessPurpose}
              onChange={(e) => setBusinessPurpose(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Receipt Text
            </label>
            <textarea
              rows={4}
              value={receiptText}
              onChange={(e) => setReceiptText(e.target.value)}
              placeholder="Paste itemized receipt text or upload a file on the right..."
              className="w-full px-3 py-2 text-xs font-mono leading-relaxed border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
            />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Claim to Batch
            </button>
          </div>
        </form>

        {/* Right: Receipt Uploader & Live OCR Extraction */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-gradient-to-br from-indigo-600 to-blue-700 rounded-xl p-5 text-white">
            <div className="bg-white text-slate-900 rounded-lg p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Receipt OCR & Structured Extraction
                </h3>
                <button
                  type="button"
                  onClick={handleLoadSampleReceiptPhoto}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Try Sample Receipt Photo
                </button>
              </div>

              <label className="border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 rounded-lg p-5 flex flex-col items-center justify-center text-center cursor-pointer transition-colors">
                <FileUp className="w-7 h-7 text-indigo-600 mb-2" />
                <span className="text-xs font-semibold text-slate-800">
                  Click to upload receipt (.png, .jpg, .pdf, .txt)
                </span>
                <span className="text-xs text-slate-500 mt-1">
                  Up to 4 MB per receipt
                </span>
                <input
                  type="file"
                  accept=".txt,.pdf,.png,.jpg,.jpeg,.webp"
                  onChange={handleFileUpload}
                  className="sr-only"
                />
              </label>

              {attachedFile && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs bg-slate-50 px-3 py-2 rounded-md border border-slate-200">
                    <span className="font-mono truncate">
                      {attachedFile.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(undefined)}
                      className="text-rose-600 hover:underline ml-2 shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                  {attachedFile.previewUrl && (
                    <img
                      src={attachedFile.previewUrl}
                      alt="Uploaded receipt preview"
                      referrerPolicy="no-referrer"
                      className="w-full max-h-44 object-cover rounded-md border border-slate-200"
                    />
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleExtractReceipt}
                disabled={isExtracting}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors"
              >
                {isExtracting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Extracting Structured JSON...
                  </>
                ) : (
                  <>
                    <FileSearch className="w-3.5 h-3.5" />
                    Extract Receipt Fields
                  </>
                )}
              </button>

              {extractError && (
                <p className="text-xs text-rose-700 font-medium">
                  {extractError}
                </p>
              )}

              {extractedData && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {extractedData.mismatchDetected ? (
                    <div className="flex items-start gap-2 p-2.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{extractedData.mismatchNote}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Structured receipt data extracted cleanly.</span>
                    </div>
                  )}
                  <pre className="p-2.5 bg-slate-900 text-emerald-300 rounded-md text-xs font-mono overflow-x-auto max-h-48">
                    {JSON.stringify(extractedData, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>

          {/* Active Batch Queue */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Queued Claims ({claims.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={onRunAuditFromIntake}
                disabled={claims.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Audit Queue
              </button>
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {claims.map((c) => (
                <div
                  key={c.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {c.employeeName} · {c.merchantName}
                    </div>
                    <div className="text-slate-500 font-mono">
                      {c.id} · {c.expenseDate}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {formatINR(c.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveClaim(c.id)}
                      aria-label={`Remove ${c.id}`}
                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
