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
  attachPdf,
  createClient,
  deleteClient,
  getClientById,
  getClientByPhone,
  getSummary,
  listClients,
  listSmsLogs,
  recordHeartbeat,
  recordOtp,
  updateClientStatus,
} from "./db.js";
import { broadcastSse, subscribeSse } from "./events.js";
import {
  closeClientSession,
  continueClientSession,
  deliverOtpToSession,
  startClientSession,
} from "./automation.js";

const PORT = Number(process.env.PORT ?? 4173);
const HOST = process.env.HOST ?? "0.0.0.0";
const DEVICE_TOKEN =
  process.env.DEVICE_TOKEN ?? "8da7b21834a22b437cd1217cf28df6ecf2e7d2b352052a9f";

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });
await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });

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
  let uploadedPdf: { originalName: string; storedPath: string } | null = null;

  if (request.isMultipart()) {
    const parts = request.parts();
    for await (const part of parts) {
      if (part.type === "file") {
        const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${path.basename(part.filename || "webfile.pdf")}`;
        const dest = path.join(UPLOADS_DIR, safeName);
        const buf = await part.toBuffer();
        fs.writeFileSync(dest, buf);
        uploadedPdf = { originalName: part.filename || "webfile.pdf", storedPath: dest };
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
    if (uploadedPdf && fs.existsSync(uploadedPdf.storedPath)) {
      fs.unlinkSync(uploadedPdf.storedPath);
    }
    return reply.code(400).send({
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Invalid client data",
    });
  }

  const client = createClient(parsed.data, uploadedPdf);
  broadcastSse({ type: "clients_updated" });
  return reply.code(201).send({ ok: true, client });
});

app.post("/api/clients/:id/pdf", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = getClientById(id);
  if (!existing) return reply.code(404).send({ ok: false, message: "Client not found" });

  const file = await request.file();
  if (!file) return reply.code(400).send({ ok: false, message: "No PDF file provided" });

  const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${path.basename(file.filename || "webfile.pdf")}`;
  const dest = path.join(UPLOADS_DIR, safeName);
  fs.writeFileSync(dest, await file.toBuffer());

  const updated = attachPdf(id, file.filename || "webfile.pdf", dest);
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
  await closeClientSession(id);
  const deleted = deleteClient(id);
  if (!deleted) return reply.code(404).send({ ok: false, message: "Client not found" });
  broadcastSse({ type: "clients_updated" });
  return { ok: true };
});

app.listen({ port: PORT, host: HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
