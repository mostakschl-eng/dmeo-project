import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

// Load .env from current working directory, repo root, or IVAC_DATA_DIR (Electron userData)
for (const candidate of [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
  process.env.IVAC_DATA_DIR ? path.join(process.env.IVAC_DATA_DIR, ".env") : "",
]) {
  if (candidate && fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL?.trim() ?? "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
const PDF_BUCKET = process.env.SUPABASE_PDF_BUCKET?.trim() || "client-pdfs";

let client: SupabaseClient | null = null;

export function isSupabaseEnabled(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
}

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseEnabled()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }
  return client;
}

export interface SupabaseClientPayload {
  phone: string;
  phoneNormalized: string;
  fullName: string;
  password?: string;
  selectedDate: string | null;
  status: string;
  statusNote: string | null;
  deviceId: string | null;
  appVersion: string | null;
  lastHeartbeatAt: string | null;
  latestOtp: string | null;
  latestOtpAt: string | null;
  notes: string;
}

export async function syncClientToSupabase(payload: SupabaseClientPayload): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const row: Record<string, unknown> = {
      phone: payload.phone,
      phone_normalized: payload.phoneNormalized,
      full_name: payload.fullName,
      selected_date: payload.selectedDate,
      status: payload.status,
      status_note: payload.statusNote,
      device_id: payload.deviceId,
      app_version: payload.appVersion,
      last_heartbeat_at: payload.lastHeartbeatAt,
      latest_otp: payload.latestOtp,
      latest_otp_at: payload.latestOtpAt,
      notes: payload.notes,
      updated_at: new Date().toISOString(),
    };
    if (payload.password !== undefined) {
      row.ivac_password = payload.password;
    }
    await sb.from("clients").upsert(row, { onConflict: "phone_normalized" });
  } catch (err) {
    console.error("[supabase] syncClient failed:", err);
  }
}

export async function deleteClientFromSupabase(phoneNormalized: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.from("clients").delete().eq("phone_normalized", phoneNormalized);
  } catch (err) {
    console.error("[supabase] deleteClient failed:", err);
  }
}

export async function uploadPdfToSupabase(
  phoneNormalized: string,
  originalName: string,
  localPath: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !fs.existsSync(localPath)) return;
  try {
    const fileBuffer = fs.readFileSync(localPath);
    const storagePath = `${phoneNormalized}/${path.basename(localPath)}`;
    await sb.storage.from(PDF_BUCKET).upload(storagePath, fileBuffer, {
      contentType: "application/pdf",
      upsert: true,
    });

    const { data: row } = await sb
      .from("clients")
      .select("id")
      .eq("phone_normalized", phoneNormalized)
      .maybeSingle();

    if (row?.id) {
      await sb.from("client_pdfs").insert({
        client_id: row.id,
        original_name: originalName,
        storage_path: storagePath,
      });
    }
  } catch (err) {
    console.error("[supabase] uploadPdf failed:", err);
  }
}

export async function ensurePdfLocalFromSupabase(
  localPath: string,
  phoneNormalized: string,
  uploadsDir: string,
): Promise<string | null> {
  if (localPath && fs.existsSync(localPath)) {
    return localPath;
  }
  const sb = getSupabase();
  if (!sb) return null;

  try {
    const storagePath = `${phoneNormalized}/${path.basename(localPath)}`;
    const { data, error } = await sb.storage.from(PDF_BUCKET).download(storagePath);
    if (error || !data) return null;

    fs.mkdirSync(uploadsDir, { recursive: true });
    const targetPath = path.join(uploadsDir, path.basename(localPath));
    const arrayBuffer = await data.arrayBuffer();
    fs.writeFileSync(targetPath, Buffer.from(arrayBuffer));
    return targetPath;
  } catch (err) {
    console.error("[supabase] downloadPdf failed:", err);
    return null;
  }
}

export function startSupabaseRealtime(handlers: {
  onOtpInsert: (phone: string, otp: string, sender: string | null, message: string) => void;
  onClientUpdate: () => void;
}): void {
  const sb = getSupabase();
  if (!sb) return;

  sb.channel("ivac-realtime")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "sms_logs" },
      (payload) => {
        const row = payload.new as {
          phone?: string;
          otp?: string;
          sender?: string | null;
          message?: string;
        };
        if (row.phone && row.otp) {
          handlers.onOtpInsert(row.phone, row.otp, row.sender ?? null, row.message ?? "");
        }
      },
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "clients" },
      () => {
        handlers.onClientUpdate();
      },
    )
    .subscribe((status) => {
      console.log(`[supabase] Realtime status: ${status}`);
    });
}
