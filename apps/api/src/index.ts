import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import {
  ClientStatus,
  CreateClientSchema,
  DeviceConnectSchema,
  DeviceOtpSchema,
} from "@ivac/shared";
import {
  UPLOADS_DIR,
  addClientPdfs,
  createClient,
  deleteClient,
  deleteClientPdf,
  getClientById,
  getClientByPhone,
  getClientPdfById,
  getSummary,
  listClients,
  listSmsLogs,
  normalizePhone,
  recordHeartbeat,
  recordOtp,
  updateClientStatus,
} from "./db.js";
import { broadcastSse, subscribeSse } from "./events.js";
import {
  isSupabaseEnabled,
  startSupabaseRealtime,
  syncClientToSupabase,
  deleteClientFromSupabase,
  uploadPdfToSupabase,
} from "./supabase.js";
import {
  closeClientSession,
  continueClientSession,
  deliverOtpToSession,
  pauseClientSession,
  restartClientSession,
  startClientSession,
  stopClientSession,
} from "./automation.js";

const PORT = Number(process.env.PORT ?? 4173);
const HOST = process.env.HOST ?? "0.0.0.0";
const DEVICE_TOKEN =
  process.env.DEVICE_TOKEN ?? "8da7b21834a22b437cd1217cf28df6ecf2e7d2b352052a9f";

const app = Fastify({ logger: true });

function verifyDeviceToken(headerValue: string | string[] | undefined): boolean {
  const token = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  return token === DEVICE_TOKEN;
}

// ---------------------------------------------------------------------------
// Android Device Bridge Endpoints
// ---------------------------------------------------------------------------

app.get("/device/health", async (request, reply) => {
  if (!verifyDeviceToken(request.headers["x-device-token"])) {
    return reply.code(401).send({ ok: false, message: "Invalid device token" });
  }
  return { ok: true, status: "healthy", timestamp: new Date().toISOString() };
});

app.post("/device/connect", async (request, reply) => {
  if (!verifyDeviceToken(request.headers["x-device-token"])) {
    return reply.code(401).send({ ok: false, message: "Invalid device token" });
  }

  const parsed = DeviceConnectSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid payload" });
  }

  const client = recordHeartbeat(parsed.data.phone, parsed.data.deviceId, parsed.data.appVersion);
  if (!client) {
    return reply.code(404).send({
      ok: false,
      message: "Phone not registered on dashboard yet. Add the client in the web dashboard first.",
    });
  }

  broadcastSse({ type: "clients_updated" });
  return { ok: true, clientId: client.id, phone: client.phone };
});

app.post("/device/otp", async (request, reply) => {
  if (!verifyDeviceToken(request.headers["x-device-token"])) {
    return reply.code(401).send({ ok: false, message: "Invalid device token" });
  }

  const parsed = DeviceOtpSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid OTP payload" });
  }

  const existing = getClientByPhone(parsed.data.phone);
  if (!existing) {
    return reply.code(409).send({
      ok: false,
      message: "No application is waiting for this phone number.",
    });
  }

  const saved = recordOtp(
    parsed.data.phone,
    parsed.data.otp,
    parsed.data.sender,
    parsed.data.message,
  );

  if (!saved) {
    return reply.code(409).send({ ok: false, message: "No application is waiting" });
  }

  deliverOtpToSession(saved.client.id, parsed.data.otp);
  broadcastSse({
    type: "otp_received",
    clientId: saved.client.id,
    phone: saved.client.phone,
    otp: parsed.data.otp,
  });
  broadcastSse({ type: "clients_updated" });

  return { ok: true, clientId: saved.client.id, otp: parsed.data.otp };
});

// ---------------------------------------------------------------------------
// Dashboard API Endpoints
// ---------------------------------------------------------------------------

app.get("/api/events", async (_request, reply) => {
  subscribeSse(reply);
  return reply;
});

app.get("/api/summary", async () => getSummary());

app.get("/api/clients", async () => ({
  clients: listClients(),
  summary: getSummary(),
}));

app.post("/api/clients", async (request, reply) => {
  let bodyFields: Record<string, unknown> = {};
  const uploadedPdfs: { originalName: string; storedPath: string }[] = [];

  if (request.isMultipart()) {
    const parts = request.parts();
    for await (const part of parts) {
      if (part.type === "file") {
        const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${path.basename(part.filename || "webfile.pdf")}`;
        const dest = path.join(UPLOADS_DIR, safeName);
        const buf = await part.toBuffer();
        fs.writeFileSync(dest, buf);
        uploadedPdfs.push({ originalName: part.filename || "webfile.pdf", storedPath: dest });
      } else {
        bodyFields[part.fieldname] = part.value;
      }
    }
    const rawDates = bodyFields.preferredDates;
    if (typeof rawDates === "string") {
      try {
        bodyFields.preferredDates = JSON.parse(rawDates);
      } catch {
        bodyFields.preferredDates = rawDates
          .split(",")
          .map((d) => d.trim())
          .filter(Boolean);
      }
    }
  } else {
    bodyFields = (request.body as Record<string, unknown>) ?? {};
  }

  const parsed = CreateClientSchema.safeParse(bodyFields);
  if (!parsed.success) {
    for (const file of uploadedPdfs) {
      if (fs.existsSync(file.storedPath)) {
        fs.unlinkSync(file.storedPath);
      }
    }
    return reply.code(400).send({
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Invalid client data",
    });
  }

  const client = createClient(parsed.data, uploadedPdfs);
  void syncClientToSupabase({
    phone: client.phone,
    phoneNormalized: normalizePhone(client.phone),
    fullName: client.fullName,
    password: parsed.data.ivacPassword,
    selectedDate: client.selectedDate,
    status: client.status,
    statusNote: client.statusNote,
    deviceId: client.deviceId,
    appVersion: client.appVersion,
    lastHeartbeatAt: client.lastHeartbeatAt,
    latestOtp: client.latestOtp,
    latestOtpAt: client.latestOtpAt,
    notes: client.notes,
  }).then(() =>
    Promise.all(
      uploadedPdfs.map((pdf) =>
        uploadPdfToSupabase(normalizePhone(client.phone), pdf.originalName, pdf.storedPath),
      ),
    ),
  );
  broadcastSse({ type: "clients_updated" });
  return reply.code(201).send({ ok: true, client });
});

app.post("/api/clients/:id/pdf", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  const uploaded: { originalName: string; storedPath: string }[] = [];
  if (request.isMultipart()) {
    for await (const part of request.parts()) {
      if (part.type === "file") {
        const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${path.basename(part.filename || "webfile.pdf")}`;
        const dest = path.join(UPLOADS_DIR, safeName);
        fs.writeFileSync(dest, await part.toBuffer());
        uploaded.push({ originalName: part.filename || "webfile.pdf", storedPath: dest });
      }
    }
  }

  if (uploaded.length === 0) {
    return reply.code(400).send({ ok: false, message: "No PDF file provided" });
  }

  const updated = addClientPdfs(id, uploaded);
  if (updated) {
    void Promise.all(
      uploaded.map((pdf) =>
        uploadPdfToSupabase(normalizePhone(updated.phone), pdf.originalName, pdf.storedPath),
      ),
    );
  }
  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.get("/api/clients/:id/pdfs/:pdfId", async (request, reply) => {
  const params = request.params as { id: string; pdfId: string };
  const pdf = getClientPdfById(Number(params.id), Number(params.pdfId));
  if (!pdf?.storedPath || !fs.existsSync(pdf.storedPath)) {
    return reply.code(404).send({ ok: false, message: "PDF not found" });
  }

  reply.header("Content-Type", "application/pdf");
  reply.header("Content-Disposition", `inline; filename="${pdf.originalName || "webfile.pdf"}"`);
  return fs.createReadStream(pdf.storedPath);
});

app.delete("/api/clients/:id/pdfs/:pdfId", async (request, reply) => {
  const params = request.params as { id: string; pdfId: string };
  const updated = deleteClientPdf(Number(params.id), Number(params.pdfId));
  if (!updated) return reply.code(404).send({ ok: false, message: "PDF not found" });
  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.get("/api/clients/:id/pdf", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing?.pdfStoredPath || !fs.existsSync(existing.pdfStoredPath)) {
    return reply.code(404).send({ ok: false, message: "PDF not found" });
  }

  reply.header("Content-Type", "application/pdf");
  reply.header(
    "Content-Disposition",
    `inline; filename="${existing.pdfOriginalName || "webfile.pdf"}"`,
  );
  return fs.createReadStream(existing.pdfStoredPath);
});

app.get("/api/clients/:id/sms", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });
  return { logs: listSmsLogs(id) };
});

app.post("/api/clients/:id/start", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void startClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/continue", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void continueClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/pause", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void pauseClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/stop", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  await stopClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/restart", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void restartClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/request-otp", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const updated = updateClientStatus(id, "waiting_otp", "Waiting for OTP SMS from Android app");
  if (!updated) return reply.code(404).send({ ok: false, message: "Client not found" });

  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.post("/api/clients/:id/otp", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  const body = (request.body as { otp?: string }) ?? {};
  const otp = (body.otp ?? "").trim();
  if (!/^\d{4,8}$/.test(otp)) {
    return reply.code(400).send({ ok: false, message: "OTP must be 4 to 8 digits" });
  }

  const saved = recordOtp(existing.phone, otp, "Manual (Dashboard)", `Manual OTP entered: ${otp}`);
  if (!saved) return reply.code(404).send({ ok: false, message: "Client not found" });

  deliverOtpToSession(existing.id, otp);
  broadcastSse({
    type: "otp_received",
    clientId: existing.id,
    phone: existing.phone,
    otp,
  });
  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: saved.client };
});

app.patch("/api/clients/:id/status", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const body = (request.body as { status?: string; statusNote?: string; selectedDate?: string }) ?? {};
  const parsedStatus = ClientStatus.safeParse(body.status);
  if (!parsedStatus.success) {
    return reply.code(400).send({ ok: false, message: "Invalid status" });
  }

  const updated = updateClientStatus(id, parsedStatus.data, body.statusNote, body.selectedDate);
  if (!updated) return reply.code(404).send({ ok: false, message: "Client not found" });

  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.post("/api/batches/start", async (request) => {
  const body = (request.body as { clientIds?: number[] }) ?? {};
  const ids = body.clientIds ?? listClients().map((c) => c.id);
  for (const id of ids) {
    void startClientSession(id);
  }
  return { ok: true, started: ids.length };
});

app.delete("/api/clients/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  await closeClientSession(id);
  const deleted = deleteClient(id);
  if (!deleted) return reply.code(404).send({ ok: false, message: "Client not found" });
  if (existing) {
    void deleteClientFromSupabase(normalizePhone(existing.phone));
  }
  broadcastSse({ type: "clients_updated" });
  return { ok: true };
});

const WEB_DIST_DIR = process.env.IVAC_WEB_DIST?.trim();
if (WEB_DIST_DIR && fs.existsSync(WEB_DIST_DIR)) {
  const mimeTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".json": "application/json; charset=utf-8",
  };
  app.setNotFoundHandler(async (request, reply) => {
    const urlPath = (request.url.split("?")[0] ?? "/").replace(/^\/+/, "");
    if (urlPath.startsWith("api/") || urlPath.startsWith("device/")) {
      return reply.code(404).send({ ok: false, message: "Not found" });
    }
    const candidate = path.resolve(WEB_DIST_DIR, urlPath || "index.html");
    const safeFile =
      candidate.startsWith(path.resolve(WEB_DIST_DIR)) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
        ? candidate
        : path.join(WEB_DIST_DIR, "index.html");
    const ext = path.extname(safeFile).toLowerCase();
    reply.type(mimeTypes[ext] ?? "application/octet-stream");
    return reply.send(fs.readFileSync(safeFile));
  });
}

async function startServer() {
  await app.register(cors, { origin: true });
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });
  if (isSupabaseEnabled()) {
    startSupabaseRealtime({
      onOtpInsert: (phone, otp, sender, message) => {
        const saved = recordOtp(phone, otp, sender, message);
        if (saved) {
          deliverOtpToSession(saved.client.id, otp);
          broadcastSse({
            type: "otp_received",
            clientId: saved.client.id,
            phone: saved.client.phone,
            otp,
          });
          broadcastSse({ type: "clients_updated" });
        }
      },
      onClientUpdate: () => {
        broadcastSse({ type: "clients_updated" });
      },
    });
  }
  await app.listen({ port: PORT, host: HOST });
}

startServer().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
