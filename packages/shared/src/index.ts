import { z } from "zod";

export const ClientStatus = z.enum([
  "created",
  "logging_in",
  "waiting_otp",
  "logged_in",
  "selecting_slot",
  "manual_action",
  "completed",
  "failed",
]);
export type ClientStatus = z.infer<typeof ClientStatus>;

export const IvacCenterSchema = z.enum([
  "Dhaka (JFP)",
  "Dhaka (Gulshan)",
  "Chattogram",
  "Sylhet",
  "Rajshahi",
  "Khulna",
  "Rangpur",
  "Mymensingh",
  "Barishal",
  "Cumilla",
  "Noakhali",
  "Brahmanbaria",
  "Satkhira",
  "Bogura",
  "Thakurgaon",
]);
export type IvacCenter = z.infer<typeof IvacCenterSchema>;

export const CreateClientSchema = z.object({
  phone: z.string().trim().min(6, "Phone number must be at least 6 characters"),
  fullName: z.string().trim().min(1, "Client name is required"),
  webFileId: z.string().trim().optional().default(""),
  ivacCenter: z.string().trim().optional().default(""),
  visaType: z.string().trim().optional().default("Tourist"),
  batchTag: z.string().trim().optional().default("ivac 1"),
  preferredDates: z.array(z.string().trim().min(1)).min(1, "Add at least one preferred date"),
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

export interface ClientRecord {
  id: number;
  phone: string;
  fullName: string;
  webFileId: string;
  ivacCenter: string;
  visaType: string;
  batchTag: string;
  preferredDates: string[];
  selectedDate: string | null;
  pdfOriginalName: string | null;
  pdfStoredPath: string | null;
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
