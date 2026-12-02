import { z } from "zod";

export const ClientStatus = z.enum([
  "created",
  "logging_in",
  "waiting_otp",
  "logged_in",
  "selecting_slot",
  "manual_action",
  "completed",
  "stopped",
  "failed",
]);
export type ClientStatus = z.infer<typeof ClientStatus>;

export const SlotMode = z.enum(["auto", "preferred"]);
export type SlotMode = z.infer<typeof SlotMode>;

export const CreateClientSchema = z.object({
  phone: z.string().trim().min(6, "Phone number must be at least 6 characters"),
  fullName: z.string().trim().min(1, "Client name is required"),
  ivacPassword: z.string().trim().min(1, "IVAC password is required"),
  slotMode: SlotMode.optional().default("auto"),
  preferredDates: z.array(z.string().trim().min(1)).optional().default([]),
  notes: z.string().trim().optional().default(""),
});
export type CreateClientInput = z.infer<typeof CreateClientSchema>;

export const DeviceConnectSchema = z.object({
  phone: z.string().trim().min(6),
  deviceId: z.string().trim().min(1),
  appVersion: z.string().trim().optional().default("unknown"),
});
export type DeviceConnectInput = z.infer<typeof DeviceConnectSchema>;

export const DeviceOtpSchema = z.object({
  phone: z.string().trim().min(6),
  otp: z.string().trim().min(4).max(8),
  sender: z.string().nullable().optional(),
  message: z.string().trim().min(1),
});
export type DeviceOtpInput = z.infer<typeof DeviceOtpSchema>;

export const CreateDeviceKeySchema = z.object({
  phone: z.string().trim().min(6, "Phone number must be at least 6 characters"),
  label: z.string().trim().optional().default(""),
});
export type CreateDeviceKeyInput = z.infer<typeof CreateDeviceKeySchema>;

export interface DeviceKeyRecord {
  id: number;
  phone: string;
  phoneNormalized: string;
  pairKey: string;
  label: string;
  deviceId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientPdfRecord {
  id: number;
  clientId: number;
  originalName: string;
  storedPath: string;
  uploadedAt: string;
}

export interface ClientRecord {
  id: number;
  phone: string;
  fullName: string;
  hasPassword: boolean;
  slotMode: SlotMode;
  preferredDates: string[];
  selectedDate: string | null;
  pdfOriginalName: string | null;
  pdfStoredPath: string | null;
  pdfs: ClientPdfRecord[];
  status: ClientStatus;
  statusNote: string | null;
  deviceId: string | null;
  appVersion: string | null;
  lastHeartbeatAt: string | null;
  appOnline: boolean;
  latestOtp: string | null;
  latestOtpAt: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmsLogRecord {
  id: number;
  clientId: number;
  phone: string;
  otp: string;
  sender: string | null;
  message: string;
  receivedAt: string;
}

export interface DashboardSummary {
  totalClients: number;
  loggedIn: number;
  pending: number;
  manualAction: number;
  completed: number;
  appOnline: number;
}

export type SseEvent =
  | { type: "clients_updated" }
  | { type: "keys_updated" }
  | { type: "otp_received"; clientId: number; phone: string; otp: string }
  | { type: "manual_action_required"; clientId: number; phone: string; reason: string };
