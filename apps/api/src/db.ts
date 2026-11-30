import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ClientRecord,
  ClientStatus,
  CreateClientInput,
  DashboardSummary,
  SmsLogRecord,
} from "@ivac/shared";

const DATA_DIR = path.resolve(import.meta.dirname, "../data");
export const UPLOADS_DIR = path.resolve(import.meta.dirname, "../uploads");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "ivac.db"));

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL,
    phone_normalized TEXT NOT NULL,
    full_name TEXT NOT NULL,
    web_file_id TEXT NOT NULL DEFAULT '',
    ivac_center TEXT NOT NULL,
    visa_type TEXT NOT NULL DEFAULT 'Tourist',
    batch_tag TEXT NOT NULL DEFAULT 'ivac 1',
    preferred_dates TEXT NOT NULL DEFAULT '[]',
    selected_date TEXT,
    pdf_original_name TEXT,
    pdf_stored_path TEXT,
    status TEXT NOT NULL DEFAULT 'created',
    status_note TEXT,
    device_id TEXT,
    app_version TEXT,
    last_heartbeat_at TEXT,
    latest_otp TEXT,
    latest_otp_at TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_clients_phone_norm ON clients(phone_normalized);

  CREATE TABLE IF NOT EXISTS sms_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    phone TEXT NOT NULL,
    otp TEXT NOT NULL,
    sender TEXT,
    message TEXT NOT NULL,
    received_at TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
  );
`);

function seedDemoDataIfEmpty() {
  const countRow = db.prepare("SELECT COUNT(*) as total FROM clients").get() as { total: number };
  if (countRow.total > 0) return;

  const now = Date.now();
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  const insertClient = db.prepare(`
    INSERT INTO clients (
      phone, phone_normalized, full_name, web_file_id, ivac_center, visa_type,
      batch_tag, preferred_dates, selected_date, pdf_original_name,
      status, status_note, device_id, app_version, last_heartbeat_at,
      latest_otp, latest_otp_at, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const c1 = insertClient.run(
    "01403206154",
    "01403206154",
    "Tariqul Islam",
    "BGDDV849201",
    "Dhaka (JFP)",
    "Tourist",
    "ivac 1",
    JSON.stringify(["2026-12-05", "2026-12-06", "2026-12-08"]),
    null,
    "tariqul_webfile.pdf",
    "waiting_otp",
    "Waiting for IVAC login OTP from Android app",
    "1b03dc25",
    "1.2.3",
    iso(-2 * 60_000),
    "482910",
    iso(-5 * 60_000),
    "",
    iso(-60 * 60_000),
    iso(-2 * 60_000),
  );

  insertClient.run(
    "01846945444",
    "01846945444",
    "Nusrat Jahan",
    "BGDDV773120",
    "Dhaka (Gulshan)",
    "Medical",
    "ivac 1",
    JSON.stringify(["2026-12-04", "2026-12-07"]),
    null,
    "nusrat_medical.pdf",
    "manual_action",
    "CAPTCHA / payment confirmation required",
    "5573cc1f",
    "1.2.3",
    iso(-45 * 60_000),
    "913504",
    iso(-50 * 60_000),
    "",
    iso(-3 * 3600_000),
    iso(-45 * 60_000),
  );

  insertClient.run(
    "01711223344",
    "01711223344",
    "Mahmudul Hasan",
    "BGDDV619842",
    "Chattogram",
    "Tourist",
    "ivac 1",
    JSON.stringify(["2026-12-03", "2026-12-05"]),
    "2026-12-03",
    "mahmudul_visa.pdf",
    "completed",
    "Slot booked for 2026-12-03",
    "9a44fe10",
    "1.2.3",
    iso(-1 * 60_000),
    "705218",
    iso(-20 * 60_000),
    "",
    iso(-5 * 3600_000),
    iso(-15 * 60_000),
  );

  insertClient.run(
    "01738308899",
    "01738308899",
    "Sadia Afrin",
    "",
    "Sylhet",
    "Tourist",
    "ivac 1",
    JSON.stringify(["2026-12-09", "2026-12-10"]),
    null,
    null,
    "created",
    "Ready to start browser session",
    null,
    null,
    null,
    null,
    null,
    "",
    iso(-30 * 60_000),
    iso(-30 * 60_000),
  );

  db.prepare(
    "INSERT INTO sms_logs (client_id, phone, otp, sender, message, received_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    Number(c1.lastInsertRowid),
    "01403206154",
    "482910",
    "IVAC-BD",
    "Your IVAC verification OTP code is 482910. Valid for 5 minutes.",
    iso(-5 * 60_000),
  );
}

seedDemoDataIfEmpty();

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length >= 13) {
    return digits.slice(2);
  }
  return digits;
}

const ONLINE_WINDOW_MS = 20 * 60 * 1000;

function mapClientRow(row: Record<string, unknown>): ClientRecord {
  const lastHeartbeatAt = (row.last_heartbeat_at as string | null) ?? null;
  const appOnline =
    lastHeartbeatAt !== null &&
    Date.now() - new Date(lastHeartbeatAt).getTime() <= ONLINE_WINDOW_MS;

  let preferredDates: string[] = [];
  try {
    preferredDates = JSON.parse((row.preferred_dates as string) || "[]");
  } catch {
    preferredDates = [];
  }

  return {
    id: Number(row.id),
    phone: String(row.phone),
    fullName: String(row.full_name),
    webFileId: String(row.web_file_id ?? ""),
    ivacCenter: String(row.ivac_center),
    visaType: String(row.visa_type),
    batchTag: String(row.batch_tag),
    preferredDates,
    selectedDate: (row.selected_date as string | null) ?? null,
    pdfOriginalName: (row.pdf_original_name as string | null) ?? null,
    pdfStoredPath: (row.pdf_stored_path as string | null) ?? null,
    status: row.status as ClientStatus,
    statusNote: (row.status_note as string | null) ?? null,
    deviceId: (row.device_id as string | null) ?? null,
    appVersion: (row.app_version as string | null) ?? null,
    lastHeartbeatAt,
    appOnline,
    latestOtp: (row.latest_otp as string | null) ?? null,
    latestOtpAt: (row.latest_otp_at as string | null) ?? null,
    notes: String(row.notes ?? ""),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listClients(): ClientRecord[] {
  const rows = db
    .prepare("SELECT * FROM clients ORDER BY updated_at DESC, id DESC")
    .all() as Record<string, unknown>[];
  return rows.map(mapClientRow);
}

export function getClientById(id: number): ClientRecord | null {
  const row = db
    .prepare("SELECT * FROM clients WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapClientRow(row) : null;
}

export function getClientByPhone(phone: string): ClientRecord | null {
  const norm = normalizePhone(phone);
  const row = db
    .prepare("SELECT * FROM clients WHERE phone_normalized = ? ORDER BY id DESC LIMIT 1")
    .get(norm) as Record<string, unknown> | undefined;
  return row ? mapClientRow(row) : null;
}

export function createClient(
  input: CreateClientInput,
  pdf?: { originalName: string; storedPath: string } | null,
): ClientRecord {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO clients (
      phone, phone_normalized, full_name, web_file_id, ivac_center, visa_type,
      batch_tag, preferred_dates, pdf_original_name, pdf_stored_path,
      status, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?, ?)
  `);

  const result = stmt.run(
    input.phone,
    normalizePhone(input.phone),
    input.fullName,
    input.webFileId ?? "",
    input.ivacCenter,
    input.visaType,
    input.batchTag,
    JSON.stringify(input.preferredDates),
    pdf?.originalName ?? null,
    pdf?.storedPath ?? null,
    input.notes ?? "",
    now,
    now,
  );

  return getClientById(Number(result.lastInsertRowid))!;
}

export function attachPdf(id: number, originalName: string, storedPath: string): ClientRecord | null {
  const existing = getClientById(id);
  if (!existing) return null;

  if (existing.pdfStoredPath && fs.existsSync(existing.pdfStoredPath)) {
    try {
      fs.unlinkSync(existing.pdfStoredPath);
    } catch {
      // ignore cleanup error
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE clients SET pdf_original_name = ?, pdf_stored_path = ?, updated_at = ? WHERE id = ?",
  ).run(originalName, storedPath, now, id);

  return getClientById(id);
}

export function updateClientStatus(
  id: number,
  status: ClientStatus,
  statusNote?: string | null,
  selectedDate?: string | null,
): ClientRecord | null {
  const existing = getClientById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE clients
     SET status = ?,
         status_note = ?,
         selected_date = COALESCE(?, selected_date),
         updated_at = ?
     WHERE id = ?`,
  ).run(status, statusNote ?? null, selectedDate ?? null, now, id);

  return getClientById(id);
}

export function deleteClient(id: number): boolean {
  const existing = getClientById(id);
  if (!existing) return false;

  if (existing.pdfStoredPath && fs.existsSync(existing.pdfStoredPath)) {
    try {
      fs.unlinkSync(existing.pdfStoredPath);
    } catch {
      // ignore
    }
  }

  db.prepare("DELETE FROM sms_logs WHERE client_id = ?").run(id);
  const res = db.prepare("DELETE FROM clients WHERE id = ?").run(id);
  return res.changes > 0;
}

export function recordHeartbeat(
  phone: string,
  deviceId: string,
  appVersion: string,
): ClientRecord | null {
  const existing = getClientByPhone(phone);
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE clients
     SET device_id = ?, app_version = ?, last_heartbeat_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(deviceId, appVersion, now, now, existing.id);

  return getClientById(existing.id);
}

export function recordOtp(
  phone: string,
  otp: string,
  sender: string | null | undefined,
  message: string,
): { client: ClientRecord; log: SmsLogRecord } | null {
  const existing = getClientByPhone(phone);
  if (!existing) return null;

  const now = new Date().toISOString();
  const insert = db
    .prepare(
      "INSERT INTO sms_logs (client_id, phone, otp, sender, message, received_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(existing.id, phone, otp, sender ?? null, message, now);

  db.prepare(
    "UPDATE clients SET latest_otp = ?, latest_otp_at = ?, updated_at = ? WHERE id = ?",
  ).run(otp, now, now, existing.id);

  const client = getClientById(existing.id)!;
  const log: SmsLogRecord = {
    id: Number(insert.lastInsertRowid),
    clientId: existing.id,
    phone,
    otp,
    sender: sender ?? null,
    message,
    receivedAt: now,
  };

  return { client, log };
}

export function listSmsLogs(clientId: number): SmsLogRecord[] {
  const rows = db
    .prepare("SELECT * FROM sms_logs WHERE client_id = ? ORDER BY id DESC LIMIT 50")
    .all(clientId) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: Number(row.id),
    clientId: Number(row.client_id),
    phone: String(row.phone),
    otp: String(row.otp),
    sender: (row.sender as string | null) ?? null,
    message: String(row.message),
    receivedAt: String(row.received_at),
  }));
}

export function getSummary(): DashboardSummary {
  const clients = listClients();
  return {
    totalClients: clients.length,
    loggedIn: clients.filter((c) => c.status === "logged_in" || c.status === "selecting_slot")
      .length,
    pending: clients.filter((c) => c.status === "logging_in" || c.status === "waiting_otp").length,
    manualAction: clients.filter((c) => c.status === "manual_action").length,
    completed: clients.filter((c) => c.status === "completed").length,
    appOnline: clients.filter((c) => c.appOnline).length,
  };
}
