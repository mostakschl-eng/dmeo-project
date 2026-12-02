import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import {
  ClientStatus,
  CreateClientSchema,
  CreateDeviceKeySchema,
  DeviceConnectSchema,
  DeviceOtpSchema,
} from "@ivac/shared";
import {
  UPLOADS_DIR,
  addClientPdfs,
  createClient,
  deleteAllDeviceKeys,
  deleteClient,
  deleteClientPdf,
  deleteDeviceKey,
  getClientById,
  getClientByPhone,
  getClientPassword,
  getClientPdfById,
  getSummary,
  listClients,
  listDeviceKeys,
  listSmsLogs,
  normalizePhone,
  recordHeartbeat,
  recordOtp,
  updateClientStatus,
  upsertDeviceKey,
} from "./db.js";
import { broadcastSse, subscribeSse } from "./events.js";
import {
  deletePdfFromSupabase,
  downloadPdfFromSupabase,
  isSupabaseEnabled,
  startSupabaseRealtime,
  uploadPdfBufferToSupabase,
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
const HOST = process.env.HOST ?? "127.0.0.1";
const DEVICE_TOKEN = process.env.DEVICE_TOKEN?.trim();

const app = Fastify({ logger: true });

function verifyDeviceToken(headerValue: string | string[] | undefined): boolean {
  if (!DEVICE_TOKEN || DEVICE_TOKEN === "change-me-local-device-token" || typeof headerValue !== "string") {
    return false;
  }
  const expected = Buffer.from(DEVICE_TOKEN);
  const actual = Buffer.from(headerValue);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

app.addHook("onRequest", async (request, reply) => {
  const pathname = request.url.split("?", 1)[0];
  if (pathname === "/device" || pathname.startsWith("/device/")) return;

  const { host, origin, "sec-fetch-site": fetchSite } = request.headers;
  if (
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.ip) ||
    !host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
    (origin !== undefined && origin !== `http://${host}`) ||
    fetchSite === "cross-site"
  ) {
    return reply.code(403).send({ ok: false, message: "Dashboard requests must come from this PC" });
  }
  reply.header("Cache-Control", "no-store");
});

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

  const client = await recordHeartbeat(parsed.data.phone, parsed.data.deviceId, parsed.data.appVersion);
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

  const existing = await getClientByPhone(parsed.data.phone);
  if (!existing) {
    return reply.code(409).send({
      ok: false,
      message: "No application is waiting for this phone number.",
    });
  }

  const saved = await recordOtp(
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
  clients: await listClients(),
  summary: await getSummary(),
}));

type PendingPdf = { originalName: string; buffer: Buffer };
type UploadedPdf = { originalName: string; storedPath: string };

async function commitPdfs(phone: string, files: PendingPdf[]): Promise<UploadedPdf[]> {
  const norm = normalizePhone(phone);
  const result: UploadedPdf[] = [];
  for (const file of files) {
    if (isSupabaseEnabled()) {
      const storagePath = await uploadPdfBufferToSupabase(norm, file.originalName, file.buffer);
      result.push({ originalName: file.originalName, storedPath: storagePath });
    } else {
      const storedPath = path.join(UPLOADS_DIR, `${crypto.randomUUID()}.pdf`);
      fs.writeFileSync(storedPath, file.buffer, { flag: "wx" });
      result.push({ originalName: file.originalName, storedPath });
    }
  }
  return result;
}

async function removeUncommittedPdfs(files: UploadedPdf[]) {
  for (const { storedPath } of files) {
    try {
      if (isSupabaseEnabled()) {
        await deletePdfFromSupabase(storedPath);
      } else {
        fs.rmSync(storedPath, { force: true });
      }
    } catch (err) {
      app.log.error({ err }, "Failed to clean up an uncommitted PDF");
    }
  }
}

function servePdf(reply: import("fastify").FastifyReply, localPath: string, originalName: string | null) {
  const name = encodeURIComponent(originalName || "webfile.pdf")
    .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  reply.type("application/pdf");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Content-Disposition", `inline; filename="webfile.pdf"; filename*=UTF-8''${name}`);
  return reply.send(fs.createReadStream(localPath));
}

async function readPdf(part: import("@fastify/multipart").MultipartFile, pending: PendingPdf[]) {
  const buffer = await part.toBuffer();
  const originalName = part.filename || "webfile.pdf";
  if (part.fieldname !== "pdf" || !originalName.toLowerCase().endsWith(".pdf") ||
    buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw Object.assign(new Error("Upload a valid PDF file"), { statusCode: 400 });
  }
  pending.push({ originalName, buffer });
}

app.post("/api/clients", async (request, reply) => {
  const pending: PendingPdf[] = [];
  let uploaded: UploadedPdf[] = [];
  let saved = false;
  try {
    let fields: unknown = request.body ?? {};
    if (request.isMultipart()) {
      const multipartFields: Record<string, unknown> = Object.create(null);
      for await (const part of request.parts()) {
        if (part.type === "file") await readPdf(part, pending);
        else multipartFields[part.fieldname] = part.value;
      }
      if (typeof multipartFields.preferredDates === "string") {
        const raw = multipartFields.preferredDates.trim();
        if (raw.startsWith("[")) {
          try {
            multipartFields.preferredDates = JSON.parse(raw);
          } catch {
            multipartFields.preferredDates = [];
          }
        } else {
          multipartFields.preferredDates = raw
            .split(",")
            .map((d) => d.trim())
            .filter(Boolean);
        }
      }
      fields = multipartFields;
    }
    const parsed = CreateClientSchema.safeParse(fields);
    if (!parsed.success) {
      return reply.code(400).send({
        ok: false,
        message: parsed.error.issues[0]?.message ?? "Invalid client data",
      });
    }
    uploaded = await commitPdfs(parsed.data.phone, pending);
    const client = await createClient(parsed.data, uploaded);
    saved = true;
    broadcastSse({ type: "clients_updated" });
    return reply.code(201).send({ ok: true, client });
  } finally {
    if (!saved && uploaded.length > 0) await removeUncommittedPdfs(uploaded);
  }
});

app.post("/api/clients/:id/pdf", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  const pending: PendingPdf[] = [];
  let uploaded: UploadedPdf[] = [];
  let saved = false;
  try {
    if (request.isMultipart()) {
      for await (const part of request.parts()) {
        if (part.type === "file") await readPdf(part, pending);
      }
    }
    if (pending.length === 0) {
      return reply.code(400).send({ ok: false, message: "No PDF file provided" });
    }
    uploaded = await commitPdfs(existing.phone, pending);
    const updated = await addClientPdfs(id, uploaded);
    if (!updated) return reply.code(404).send({ ok: false, message: "Client not found" });
    saved = true;
    broadcastSse({ type: "clients_updated" });
    return { ok: true, client: updated };
  } finally {
    if (!saved && uploaded.length > 0) await removeUncommittedPdfs(uploaded);
  }
});

app.get("/api/clients/:id/pdfs/:pdfId", async (request, reply) => {
  const params = request.params as { id: string; pdfId: string };
  const pdf = await getClientPdfById(Number(params.id), Number(params.pdfId));
  if (!pdf?.storedPath) {
    return reply.code(404).send({ ok: false, message: "PDF not found" });
  }
  const localPath = await downloadPdfFromSupabase(pdf.storedPath, UPLOADS_DIR);
  if (!localPath || !fs.existsSync(localPath)) {
    return reply.code(404).send({ ok: false, message: "PDF not found" });
  }

  return servePdf(reply, localPath, pdf.originalName);
});

app.delete("/api/clients/:id/pdfs/:pdfId", async (request, reply) => {
  const params = request.params as { id: string; pdfId: string };
  const deleted = await deleteClientPdf(Number(params.id), Number(params.pdfId));
  if (!deleted) return reply.code(404).send({ ok: false, message: "PDF not found" });
  const updated = await getClientById(Number(params.id));
  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.get("/api/clients/:id/pdf", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing?.pdfStoredPath) {
    return reply.code(404).send({ ok: false, message: "PDF not found" });
  }
  const localPath = await downloadPdfFromSupabase(existing.pdfStoredPath, UPLOADS_DIR);
  if (!localPath || !fs.existsSync(localPath)) {
    return reply.code(404).send({ ok: false, message: "PDF not found" });
  }

  return servePdf(reply, localPath, existing.pdfOriginalName);
});

app.get("/api/clients/:id/sms", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });
  return { logs: await listSmsLogs(id) };
});

app.get("/api/clients/:id/password", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const password = await getClientPassword(id);
  if (password === null) return reply.code(404).send({ ok: false, message: "Client not found" });
  return { ok: true, password };
});

app.post("/api/clients/:id/start", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void startClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/continue", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void continueClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/pause", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void pauseClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/stop", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  await stopClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/restart", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  void restartClientSession(id);
  return { ok: true };
});

app.post("/api/clients/:id/request-otp", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const updated = await updateClientStatus(id, "waiting_otp", "Waiting for OTP SMS from Android app");
  if (!updated) return reply.code(404).send({ ok: false, message: "Client not found" });

  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.post("/api/clients/:id/otp", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  const body = (request.body as { otp?: string }) ?? {};
  const otp = (body.otp ?? "").trim();
  if (!/^\d{4,8}$/.test(otp)) {
    return reply.code(400).send({ ok: false, message: "OTP must be 4 to 8 digits" });
  }

  const saved = await recordOtp(existing.phone, otp, "Manual (Dashboard)", `Manual OTP entered: ${otp}`);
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

  const updated = await updateClientStatus(id, parsedStatus.data, body.statusNote, body.selectedDate);
  if (!updated) return reply.code(404).send({ ok: false, message: "Client not found" });

  broadcastSse({ type: "clients_updated" });
  return { ok: true, client: updated };
});

app.post("/api/batches/start", async (request) => {
  const body = (request.body as { clientIds?: number[] }) ?? {};
  const ids = body.clientIds ?? (await listClients()).map((c) => c.id);
  for (const id of ids) {
    void startClientSession(id);
  }
  return { ok: true, started: ids.length };
});

app.delete("/api/clients/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  await closeClientSession(id);
  const deleted = await deleteClient(id);
  if (!deleted) return reply.code(404).send({ ok: false, message: "Client not found" });
  broadcastSse({ type: "clients_updated" });
  return { ok: true };
});

// ---------------------------------------------------------------------------
// Device Pairing Keys Endpoints (stored in Supabase)
// ---------------------------------------------------------------------------

app.get("/api/keys", async () => ({
  keys: await listDeviceKeys(),
  supabaseEnabled: isSupabaseEnabled(),
}));

app.post("/api/keys", async (request, reply) => {
  const parsed = CreateDeviceKeySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Invalid key request",
    });
  }

  const key = await upsertDeviceKey(parsed.data.phone, parsed.data.label);
  broadcastSse({ type: "keys_updated" });
  broadcastSse({ type: "clients_updated" });
  return reply.code(201).send({ ok: true, key });
});

app.delete("/api/keys/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const removed = await deleteDeviceKey(id);
  if (!removed) return reply.code(404).send({ ok: false, message: "Key not found" });

  broadcastSse({ type: "keys_updated" });
  broadcastSse({ type: "clients_updated" });
  return { ok: true };
});

app.delete("/api/keys", async () => {
  await deleteAllDeviceKeys();
  broadcastSse({ type: "keys_updated" });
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
    const relative = path.relative(WEB_DIST_DIR, candidate);
    const safeFile =
      relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) &&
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
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });
  if (isSupabaseEnabled()) {
    startSupabaseRealtime({
      onOtpReceived: async (phoneNormalized, otp) => {
        const client = await getClientByPhone(phoneNormalized);
        if (client) {
          deliverOtpToSession(client.id, otp);
          broadcastSse({
            type: "otp_received",
            clientId: client.id,
            phone: client.phone,
            otp,
          });
        }
        broadcastSse({ type: "clients_updated" });
      },
      onClientsChanged: () => {
        broadcastSse({ type: "clients_updated" });
      },
      onKeysChanged: () => {
        broadcastSse({ type: "keys_updated" });
      },
    });
  }
  const address = await app.listen({ port: PORT, host: HOST });
  process.send?.(address);
}

startServer().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
