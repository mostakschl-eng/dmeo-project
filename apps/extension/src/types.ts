export type ClientStatus =
  | "created"
  | "logging_in"
  | "waiting_otp"
  | "logged_in"
  | "selecting_slot"
  | "manual_action"
  | "completed"
  | "stopped"
  | "failed";

export type SlotMode = "auto" | "preferred";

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

export interface DeviceKeyRecord {
  id: number;
  phone: string;
  phoneNormalized: string;
  pairKey: string;
  label: string;
  deviceId: string | null;
  isActive: boolean;
  appOnline: boolean;
  lastHeartbeatAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardSummary {
  totalClients: number;
  loggedIn: number;
  pending: number;
  manualAction: number;
  completed: number;
  appOnline: number;
}
