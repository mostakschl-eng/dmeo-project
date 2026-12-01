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

export const CreateClientSchema = z.object({
  phone: z.string().trim().min(6, "Phone number must be at least 6 characters"),
  fullName: z.string().trim().min(1, "Client name is required"),
  ivacPassword: z.string().trim().min(1, "IVAC password is required"),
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
  | { type: "otp_received"; clientId: number; phone: string; otp: string }
  | { type: "manual_action_required"; clientId: number; phone: string; reason: string };
