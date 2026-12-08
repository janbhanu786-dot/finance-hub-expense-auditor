import fs from "fs";
import path from "path";
import type { AuditLogEntry } from "../src/types/audit.ts";

const DATA_DIR = path.resolve(process.cwd(), "data");
const LOG_FILE = path.join(DATA_DIR, "audit_logs.json");

function ensureStore(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(LOG_FILE)) {
    fs.writeFileSync(LOG_FILE, "[]", "utf-8");
  }
}

export function readAuditLogs(): AuditLogEntry[] {
  try {
    ensureStore();
    const raw = fs.readFileSync(LOG_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AuditLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendAuditLogs(entries: AuditLogEntry[]): AuditLogEntry[] {
  ensureStore();
  const existing = readAuditLogs();
  const updated = [...entries, ...existing].slice(0, 250);
  fs.writeFileSync(LOG_FILE, JSON.stringify(updated, null, 2), "utf-8");
  return updated;
}
