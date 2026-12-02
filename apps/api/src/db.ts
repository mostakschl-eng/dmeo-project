import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ClientPdfRecord,
  ClientRecord,
  ClientStatus,
  CreateClientInput,
  DashboardSummary,
  DeviceKeyRecord,
  SlotMode,
  SmsLogRecord,
} from "@ivac/shared";
import {
  deletePdfFromSupabase,
  getSupabase,
  requireSupabase,
} from "./supabase.js";

const BASE_DATA_DIR = process.env.IVAC_DATA_DIR?.trim();
const MODULE_DIR = typeof __dirname !== "undefined" ? __dirname : import.meta.dirname;
export const UPLOADS_DIR = BASE_DATA_DIR
  ? path.resolve(BASE_DATA_DIR, "pdf-cache")
  : path.resolve(MODULE_DIR, "../pdf-cache");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length >= 13) {
    return digits.slice(2);
  }
  return digits;
}

const ONLINE_WINDOW_MS = 20 * 60 * 1000;
const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generatePairKeyCode(): string {
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, (b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join("");
  return `IVAC-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function isOnline(lastHeartbeatAt: string | null): boolean {
  if (!lastHeartbeatAt) return false;
  const ts = Date.parse(lastHeartbeatAt);
  return Number.isFinite(ts) && Date.now() - ts <= ONLINE_WINDOW_MS;
}

function useMemoryDb(): boolean {
  return process.env.IVAC_USE_MEMORY_DB === "true";
}

// ---------------------------------------------------------------------------
// In-Memory Store (ONLY used when IVAC_USE_MEMORY_DB=true for offline tests)
// ---------------------------------------------------------------------------

interface MemActivity {
  deviceId: string | null;
  appVersion: string | null;
  lastHeartbeatAt: string | null;
  latestOtp: string | null;
  latestOtpAt: string | null;
  smsLogs: SmsLogRecord[];
}

interface MemClient extends ClientRecord {
  phoneNormalized: string;
  ivacPassword: string;
  deviceKeyId: number | null;
}

const mem = {
  nextClientId: 1,
  nextPdfId: 1,
  nextKeyId: 1,
  nextOtpId: 1,
  clients: new Map<number, MemClient>(),
  keys: new Map<number, DeviceKeyRecord>(),
  activity: new Map<string, MemActivity>(),
};

function toPublicClient(c: MemClient): ClientRecord {
  const act = mem.activity.get(c.phoneNormalized);
  const lastHeartbeatAt = act?.lastHeartbeatAt ?? null;
  return {
    id: c.id,
    phone: c.phone,
    fullName: c.fullName,
    hasPassword: c.hasPassword,
    slotMode: c.slotMode,
    preferredDates: c.preferredDates,
    selectedDate: c.selectedDate,
    pdfOriginalName: c.pdfs[0]?.originalName ?? null,
    pdfStoredPath: c.pdfs[0]?.storedPath ?? null,
    pdfs: c.pdfs,
    status: c.status,
    statusNote: c.statusNote,
    deviceId: act?.deviceId ?? null,
    appVersion: act?.appVersion ?? null,
    lastHeartbeatAt,
    appOnline: isOnline(lastHeartbeatAt),
    latestOtp: act?.latestOtp ?? null,
    latestOtpAt: act?.latestOtpAt ?? null,
    notes: c.notes,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Supabase Row Mappers (3-table schema: device_keys, clients, device_activity)
// ---------------------------------------------------------------------------

interface ActivityRow {
  phone_normalized: string;
  device_id: string | null;
  app_version: string | null;
  last_heartbeat_at: string | null;
  latest_otp: string | null;
  latest_otp_at: string | null;
  sms_logs: unknown;
}

function parseJsonPdfs(raw: unknown, clientId: number): ClientPdfRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const p = (item ?? {}) as Record<string, unknown>;
    return {
      id: Number(p.id ?? idx + 1),
      clientId,
      originalName: String(p.originalName ?? "webfile.pdf"),
      storedPath: String(p.storagePath ?? p.storedPath ?? ""),
      uploadedAt: String(p.uploadedAt ?? new Date().toISOString()),
    };
  });
}

function parsePreferredDates(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((d) => String(d).trim()).filter(Boolean);
}

function parseJsonSmsLogs(raw: unknown, clientId: number, phone: string): SmsLogRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const s = (item ?? {}) as Record<string, unknown>;
    return {
      id: Number(s.id ?? idx + 1),
      clientId,
      phone,
      otp: String(s.otp ?? ""),
      sender: (s.sender as string | null) ?? null,
      message: String(s.message ?? ""),
      receivedAt: String(s.receivedAt ?? new Date().toISOString()),
    };
  });
}

function mapClientRow(row: Record<string, unknown>, act: ActivityRow | undefined): ClientRecord {
  const id = Number(row.id);
  const pdfs = parseJsonPdfs(row.pdfs, id);
  const lastHeartbeatAt = act?.last_heartbeat_at ?? null;
  const rawMode = String(row.slot_mode ?? "auto");
  const slotMode: SlotMode = rawMode === "preferred" ? "preferred" : "auto";
  return {
    id,
    phone: String(row.phone),
    fullName: String(row.full_name),
    hasPassword: Boolean(String(row.ivac_password ?? "").trim()),
    slotMode,
    preferredDates: parsePreferredDates(row.preferred_dates),
    selectedDate: (row.selected_date as string | null) ?? null,
    pdfOriginalName: pdfs[0]?.originalName ?? null,
    pdfStoredPath: pdfs[0]?.storedPath ?? null,
    pdfs,
    status: String(row.status) as ClientStatus,
    statusNote: (row.status_note as string | null) ?? null,
    deviceId: act?.device_id ?? null,
    appVersion: act?.app_version ?? null,
    lastHeartbeatAt,
    appOnline: isOnline(lastHeartbeatAt),
    latestOtp: act?.latest_otp ?? null,
    latestOtpAt: act?.latest_otp_at ?? null,
    notes: String(row.notes ?? ""),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapDeviceKeyRow(row: Record<string, unknown>): DeviceKeyRecord {
  return {
    id: Number(row.id),
    phone: String(row.phone),
    phoneNormalized: String(row.phone_normalized),
    pairKey: String(row.pair_key),
    label: String(row.label ?? ""),
    deviceId: (row.device_id as string | null) ?? null,
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

// ---------------------------------------------------------------------------
// Clients CRUD
// ---------------------------------------------------------------------------

export async function listClients(): Promise<ClientRecord[]> {
  if (useMemoryDb()) {
    return Array.from(mem.clients.values())
      .sort((a, b) => b.id - a.id)
      .map(toPublicClient);
  }

  const sb = requireSupabase();
  const [clientsRes, actRes] = await Promise.all([
    sb.from("clients").select("*").order("id", { ascending: false }),
    sb
      .from("device_activity")
      .select("phone_normalized, device_id, app_version, last_heartbeat_at, latest_otp, latest_otp_at"),
  ]);

  if (clientsRes.error) throw new Error(clientsRes.error.message);
  if (actRes.error) throw new Error(actRes.error.message);

  const actByPhone = new Map<string, ActivityRow>();
  for (const row of (actRes.data ?? []) as ActivityRow[]) {
    actByPhone.set(row.phone_normalized, row);
  }

  return (clientsRes.data ?? []).map((row) =>
    mapClientRow(row, actByPhone.get(String(row.phone_normalized))),
  );
}

export async function getClientById(id: number): Promise<ClientRecord | null> {
  if (useMemoryDb()) {
    const found = mem.clients.get(id);
    return found ? toPublicClient(found) : null;
  }

  const sb = requireSupabase();
  const { data: row, error } = await sb.from("clients").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return null;

  const { data: act } = await sb
    .from("device_activity")
    .select("phone_normalized, device_id, app_version, last_heartbeat_at, latest_otp, latest_otp_at")
    .eq("phone_normalized", String(row.phone_normalized))
    .maybeSingle();

  return mapClientRow(row, (act as ActivityRow | null) ?? undefined);
}

export async function getClientByPhone(phone: string): Promise<ClientRecord | null> {
  const norm = normalizePhone(phone);
  if (useMemoryDb()) {
    for (const c of mem.clients.values()) {
      if (c.phoneNormalized === norm) return toPublicClient(c);
    }
    return null;
  }

  const sb = requireSupabase();
  const { data: row, error } = await sb
    .from("clients")
    .select("*")
    .eq("phone_normalized", norm)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return null;
  return getClientById(Number(row.id));
}

export async function getClientPassword(id: number): Promise<string | null> {
  if (useMemoryDb()) {
    return mem.clients.get(id)?.ivacPassword ?? null;
  }

  const sb = requireSupabase();
  const { data, error } = await sb
    .from("clients")
    .select("ivac_password")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? String(data.ivac_password ?? "") : null;
}

export async function createClient(
  input: CreateClientInput,
  pdfs: { originalName: string; storedPath: string }[] = [],
): Promise<ClientRecord> {
  const phoneNormalized = normalizePhone(input.phone);
  const now = new Date().toISOString();
  const slotMode: SlotMode = input.slotMode === "preferred" ? "preferred" : "auto";
  const preferredDates = (input.preferredDates ?? []).map((d) => d.trim()).filter(Boolean);

  if (useMemoryDb()) {
    const existing = Array.from(mem.clients.values()).find(
      (c) => c.phoneNormalized === phoneNormalized,
    );
    const id = existing?.id ?? mem.nextClientId++;
    const linkedKey = Array.from(mem.keys.values()).find(
      (k) => k.phoneNormalized === phoneNormalized,
    );
    const pdfRecords: ClientPdfRecord[] = [
      ...(existing?.pdfs ?? []),
      ...pdfs.map((p) => ({
        id: mem.nextPdfId++,
        clientId: id,
        originalName: p.originalName,
        storedPath: p.storedPath,
        uploadedAt: now,
      })),
    ];
    const record: MemClient = {
      id,
      phone: input.phone.trim(),
      phoneNormalized,
      fullName: input.fullName.trim(),
      ivacPassword: input.ivacPassword.trim(),
      hasPassword: Boolean(input.ivacPassword.trim()),
      slotMode,
      preferredDates,
      selectedDate: existing?.selectedDate ?? null,
      pdfOriginalName: pdfRecords[0]?.originalName ?? null,
      pdfStoredPath: pdfRecords[0]?.storedPath ?? null,
      pdfs: pdfRecords,
      status: existing?.status ?? "created",
      statusNote: existing?.statusNote ?? null,
      deviceId: null,
      appVersion: null,
      lastHeartbeatAt: null,
      appOnline: false,
      latestOtp: null,
      latestOtpAt: null,
      notes: input.notes ?? "",
      deviceKeyId: linkedKey?.id ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    mem.clients.set(id, record);
    return toPublicClient(record);
  }

  const sb = requireSupabase();
  const [{ data: keyRow }, { data: existingRow }] = await Promise.all([
    sb.from("device_keys").select("id").eq("phone_normalized", phoneNormalized).maybeSingle(),
    sb.from("clients").select("id, pdfs").eq("phone_normalized", phoneNormalized).maybeSingle(),
  ]);

  const existingPdfs = Array.isArray(existingRow?.pdfs)
    ? (existingRow.pdfs as Array<Record<string, unknown>>)
    : [];
  const nextPdfs = [
    ...existingPdfs,
    ...pdfs.map((p, idx) => ({
      id: Date.now() + idx,
      originalName: p.originalName,
      storagePath: p.storedPath,
      uploadedAt: now,
    })),
  ];

  const { data: upserted, error } = await sb
    .from("clients")
    .upsert(
      {
        phone: input.phone.trim(),
        phone_normalized: phoneNormalized,
        full_name: input.fullName.trim(),
        ivac_password: input.ivacPassword.trim(),
        slot_mode: slotMode,
        preferred_dates: preferredDates,
        notes: input.notes ?? "",
        device_key_id: keyRow?.id ?? null,
        pdfs: nextPdfs,
        updated_at: now,
      },
      { onConflict: "phone_normalized" },
    )
    .select("id")
    .single();

  if (error || !upserted) {
    throw new Error(error?.message ?? "Failed to create client in Supabase");
  }
  const created = await getClientById(Number(upserted.id));
  if (!created) throw new Error("Failed to load created client");
  return created;
}

export async function addClientPdfs(
  clientId: number,
  pdfs: { originalName: string; storedPath: string }[],
): Promise<ClientRecord | null> {
  if (pdfs.length === 0) return getClientById(clientId);
  const now = new Date().toISOString();

  if (useMemoryDb()) {
    const c = mem.clients.get(clientId);
    if (!c) return null;
    for (const p of pdfs) {
      c.pdfs.push({
        id: mem.nextPdfId++,
        clientId,
        originalName: p.originalName,
        storedPath: p.storedPath,
        uploadedAt: now,
      });
    }
    c.updatedAt = now;
    return toPublicClient(c);
  }

  const sb = requireSupabase();
  const { data: row, error: fetchErr } = await sb
    .from("clients")
    .select("pdfs")
    .eq("id", clientId)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!row) return null;

  const existingPdfs = Array.isArray(row.pdfs)
    ? (row.pdfs as Array<Record<string, unknown>>)
    : [];
  const nextPdfs = [
    ...existingPdfs,
    ...pdfs.map((p, idx) => ({
      id: Date.now() + idx,
      originalName: p.originalName,
      storagePath: p.storedPath,
      uploadedAt: now,
    })),
  ];

  const { error } = await sb
    .from("clients")
    .update({ pdfs: nextPdfs, updated_at: now })
    .eq("id", clientId);
  if (error) throw new Error(error.message);
  return getClientById(clientId);
}

export async function getClientPdfById(
  clientId: number,
  pdfId: number,
): Promise<ClientPdfRecord | null> {
  const client = await getClientById(clientId);
  return client?.pdfs.find((p) => p.id === pdfId) ?? null;
}

export async function deleteClientPdf(clientId: number, pdfId: number): Promise<boolean> {
  if (useMemoryDb()) {
    const c = mem.clients.get(clientId);
    if (!c) return false;
    const target = c.pdfs.find((p) => p.id === pdfId);
    if (!target) return false;
    c.pdfs = c.pdfs.filter((p) => p.id !== pdfId);
    if (target.storedPath && fs.existsSync(target.storedPath)) {
      fs.rmSync(target.storedPath, { force: true });
    }
    return true;
  }

  const client = await getClientById(clientId);
  if (!client) return false;
  const target = client.pdfs.find((p) => p.id === pdfId);
  if (!target) return false;

  const remaining = client.pdfs
    .filter((p) => p.id !== pdfId)
    .map((p) => ({
      id: p.id,
      originalName: p.originalName,
      storagePath: p.storedPath,
      uploadedAt: p.uploadedAt,
    }));

  const sb = requireSupabase();
  const { error } = await sb
    .from("clients")
    .update({ pdfs: remaining, updated_at: new Date().toISOString() })
    .eq("id", clientId);
  if (error) throw new Error(error.message);

  await deletePdfFromSupabase(target.storedPath);
  return true;
}

export async function updateClientStatus(
  clientId: number,
  status: ClientStatus,
  statusNote?: string | null,
  selectedDate?: string | null,
): Promise<ClientRecord | null> {
  const now = new Date().toISOString();

  if (useMemoryDb()) {
    const c = mem.clients.get(clientId);
    if (!c) return null;
    c.status = status;
    if (statusNote !== undefined) c.statusNote = statusNote;
    if (selectedDate !== undefined) c.selectedDate = selectedDate;
    c.updatedAt = now;
    return toPublicClient(c);
  }

  const sb = requireSupabase();
  const updatePayload: Record<string, unknown> = {
    status,
    updated_at: now,
  };
  if (statusNote !== undefined) updatePayload.status_note = statusNote;
  if (selectedDate !== undefined) updatePayload.selected_date = selectedDate;

  const { error } = await sb.from("clients").update(updatePayload).eq("id", clientId);
  if (error) throw new Error(error.message);
  return getClientById(clientId);
}

export async function deleteClient(clientId: number): Promise<boolean> {
  if (useMemoryDb()) {
    return mem.clients.delete(clientId);
  }

  const existing = await getClientById(clientId);
  if (!existing) return false;

  for (const pdf of existing.pdfs) {
    await deletePdfFromSupabase(pdf.storedPath);
  }

  const sb = requireSupabase();
  const { error } = await sb.from("clients").delete().eq("id", clientId);
  if (error) throw new Error(error.message);
  return true;
}

// ---------------------------------------------------------------------------
// Mobile Device Activity (device_activity table: heartbeat + OTP + sms_logs)
// ---------------------------------------------------------------------------

export async function recordHeartbeat(
  phone: string,
  deviceId: string,
  appVersion: string,
): Promise<ClientRecord | null> {
  const norm = normalizePhone(phone);
  const now = new Date().toISOString();

  if (useMemoryDb()) {
    const prev = mem.activity.get(norm);
    mem.activity.set(norm, {
      deviceId,
      appVersion,
      lastHeartbeatAt: now,
      latestOtp: prev?.latestOtp ?? null,
      latestOtpAt: prev?.latestOtpAt ?? null,
      smsLogs: prev?.smsLogs ?? [],
    });
    return getClientByPhone(phone);
  }

  const sb = requireSupabase();
  const { data: keyRow } = await sb
    .from("device_keys")
    .select("id")
    .eq("phone_normalized", norm)
    .maybeSingle();

  if (keyRow?.id) {
    await sb.from("device_activity").upsert(
      {
        device_key_id: keyRow.id,
        phone_normalized: norm,
        device_id: deviceId,
        app_version: appVersion,
        last_heartbeat_at: now,
        updated_at: now,
      },
      { onConflict: "phone_normalized" },
    );
  }

  return getClientByPhone(phone);
}

export async function recordOtp(
  phone: string,
  otp: string,
  sender: string | null | undefined,
  message: string,
): Promise<{ client: ClientRecord; log: SmsLogRecord } | null> {
  const norm = normalizePhone(phone);
  const now = new Date().toISOString();
  const existing = await getClientByPhone(phone);
  if (!existing) return null;

  if (useMemoryDb()) {
    const prev = mem.activity.get(norm);
    const log: SmsLogRecord = {
      id: mem.nextOtpId++,
      clientId: existing.id,
      phone: existing.phone,
      otp,
      sender: sender ?? null,
      message,
      receivedAt: now,
    };
    mem.activity.set(norm, {
      deviceId: prev?.deviceId ?? null,
      appVersion: prev?.appVersion ?? null,
      lastHeartbeatAt: prev?.lastHeartbeatAt ?? null,
      latestOtp: otp,
      latestOtpAt: now,
      smsLogs: [log, ...(prev?.smsLogs ?? [])].slice(0, 50),
    });
    const refreshed = await getClientById(existing.id);
    return refreshed ? { client: refreshed, log } : null;
  }

  const sb = requireSupabase();
  const [{ data: keyRow }, { data: actRow }] = await Promise.all([
    sb.from("device_keys").select("id").eq("phone_normalized", norm).maybeSingle(),
    sb.from("device_activity").select("sms_logs").eq("phone_normalized", norm).maybeSingle(),
  ]);

  const logId = Date.now();
  const entry = {
    id: logId,
    otp,
    sender: sender ?? null,
    message,
    receivedAt: now,
  };
  const existingLogs = Array.isArray(actRow?.sms_logs) ? actRow.sms_logs : [];
  const nextLogs = [entry, ...existingLogs].slice(0, 50);

  if (keyRow?.id) {
    const { error } = await sb.from("device_activity").upsert(
      {
        device_key_id: keyRow.id,
        phone_normalized: norm,
        latest_otp: otp,
        latest_otp_at: now,
        sms_logs: nextLogs,
        updated_at: now,
      },
      { onConflict: "phone_normalized" },
    );
    if (error) throw new Error(error.message);
  }

  const updatedClient = await getClientById(existing.id);
  if (!updatedClient) return null;
  return {
    client: updatedClient,
    log: {
      id: logId,
      clientId: updatedClient.id,
      phone: updatedClient.phone,
      otp,
      sender: sender ?? null,
      message,
      receivedAt: now,
    },
  };
}

export async function listSmsLogs(clientId: number): Promise<SmsLogRecord[]> {
  const client = await getClientById(clientId);
  if (!client) return [];
  const norm = normalizePhone(client.phone);

  if (useMemoryDb()) {
    return mem.activity.get(norm)?.smsLogs ?? [];
  }

  const sb = requireSupabase();
  const { data, error } = await sb
    .from("device_activity")
    .select("sms_logs")
    .eq("phone_normalized", norm)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return [];
  return parseJsonSmsLogs(data.sms_logs, clientId, client.phone);
}

export async function getSummary(): Promise<DashboardSummary> {
  const clients = await listClients();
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

// ---------------------------------------------------------------------------
// Device Pairing Keys CRUD (device_keys table — cascades to device_activity)
// ---------------------------------------------------------------------------

export async function listDeviceKeys(): Promise<DeviceKeyRecord[]> {
  if (useMemoryDb()) {
    return Array.from(mem.keys.values()).sort((a, b) => b.id - a.id);
  }

  const sb = requireSupabase();
  const { data, error } = await sb
    .from("device_keys")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapDeviceKeyRow);
}

export async function upsertDeviceKey(
  phone: string,
  label = "",
  customKey?: string,
): Promise<DeviceKeyRecord> {
  const norm = normalizePhone(phone);
  const pairKey = (customKey?.trim() || generatePairKeyCode()).toUpperCase();
  const now = new Date().toISOString();

  if (useMemoryDb()) {
    const existing = Array.from(mem.keys.values()).find((k) => k.phoneNormalized === norm);
    const id = existing?.id ?? mem.nextKeyId++;
    const record: DeviceKeyRecord = {
      id,
      phone: phone.trim(),
      phoneNormalized: norm,
      pairKey,
      label: label.trim() || existing?.label || "",
      deviceId: null,
      isActive: true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    mem.keys.set(id, record);
    return record;
  }

  const sb = requireSupabase();
  const { data, error } = await sb
    .from("device_keys")
    .upsert(
      {
        phone: phone.trim(),
        phone_normalized: norm,
        pair_key: pairKey,
        label: label.trim(),
        device_id: null,
        is_active: true,
        updated_at: now,
      },
      { onConflict: "phone_normalized" },
    )
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to save device key in Supabase");
  }

  await sb
    .from("clients")
    .update({ device_key_id: Number(data.id), updated_at: now })
    .eq("phone_normalized", norm);

  return mapDeviceKeyRow(data);
}

export async function deleteDeviceKey(id: number): Promise<DeviceKeyRecord | null> {
  if (useMemoryDb()) {
    const existing = mem.keys.get(id);
    if (!existing) return null;
    mem.keys.delete(id);
    mem.activity.delete(existing.phoneNormalized);
    return existing;
  }

  const sb = requireSupabase();
  const { data: existing } = await sb
    .from("device_keys")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!existing) return null;

  // Deleting from device_keys automatically cascades to device_activity (ON DELETE CASCADE)
  const { error } = await sb.from("device_keys").delete().eq("id", id);
  if (error) throw new Error(error.message);

  return mapDeviceKeyRow(existing);
}

export async function deleteAllDeviceKeys(): Promise<void> {
  if (useMemoryDb()) {
    mem.keys.clear();
    mem.activity.clear();
    return;
  }

  const sb = requireSupabase();
  // Deleting from device_keys automatically cascades to device_activity (ON DELETE CASCADE)
  const { error } = await sb.from("device_keys").delete().gte("id", 0);
  if (error) throw new Error(error.message);
}
