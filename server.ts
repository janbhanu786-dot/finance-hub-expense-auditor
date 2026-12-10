import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  extractReceiptStructured,
  formatFriendlyAuditError,
  runComplianceAudit,
} from "./server/auditAgent.ts";
import { readAuditLogs } from "./server/auditLogStore.ts";
import {
  runDeterministicPolicyAudit,
  runDeterministicTestSuite,
} from "./server/policyAndFraud.ts";
import type { ExpenseClaim } from "./src/types/audit.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "15mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/audit-logs", (_req, res) => {
    res.json({ logs: readAuditLogs() });
  });

  app.get("/api/run-tests", (_req, res) => {
    const results = runDeterministicTestSuite();
    res.json({
      total: results.length,
      passed: results.filter((r) => r.passed).length,
      results,
    });
  });

  app.post("/api/extract-receipt", async (req, res) => {
    try {
      const { receiptText, mimeType, base64Data, claimedAmount } = req.body as {
        receiptText?: string;
        mimeType?: string;
        base64Data?: string;
        claimedAmount?: number;
      };

      if (!receiptText?.trim() && !base64Data) {
        res.status(400).json({
          error: "Provide receipt text or upload a receipt image/PDF.",
        });
        return;
      }

      const extracted = await extractReceiptStructured({
        receiptText,
        mimeType,
        base64Data,
        claimedAmount,
      });

      res.json(extracted);
    } catch (err: unknown) {
      const message = formatFriendlyAuditError(err);
      const status = message.includes("temporarily busy") ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/audit", async (req, res) => {
    try {
      const { batchId, batchName, claims } = req.body as {
        batchId?: string;
        batchName?: string;
        claims?: ExpenseClaim[];
      };

      if (!Array.isArray(claims) || claims.length === 0) {
        res.status(400).json({
          error: "Request must include a non-empty claims array.",
        });
        return;
      }

      const result = await runComplianceAudit(
        batchId || `batch-${Date.now()}`,
        batchName || "Custom Expense Batch",
        claims
      );

      res.json(result);
    } catch (err: unknown) {
      const message = formatFriendlyAuditError(err);
      const status =
        message.includes("Settings > Secrets") ||
        message.includes("Access key")
          ? 403
          : message.includes("Too many requests")
          ? 429
          : message.includes("temporarily busy")
          ? 503
          : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/audit-rules", (req, res) => {
    const { batchId, batchName, claims } = req.body as {
      batchId?: string;
      batchName?: string;
      claims?: ExpenseClaim[];
    };

    if (!Array.isArray(claims) || claims.length === 0) {
      res.status(400).json({
        error: "Request must include a non-empty claims array.",
      });
      return;
    }

    const result = runDeterministicPolicyAudit(
      batchId || `batch-${Date.now()}`,
      batchName || "Custom Expense Batch",
      claims
    );
    res.json(result);
  });

  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*splat}", (_req, res) => {
      const indexPath = path.join(distDir, "index.html");
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send("Build artifacts not found. Run npm run build first.");
      }
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`Expense Auditor server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
