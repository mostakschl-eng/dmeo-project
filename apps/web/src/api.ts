import type {
  ClientRecord,
  ClientStatus,
  DashboardSummary,
  SmsLogRecord,
} from "@ivac/shared";

export interface ClientsResponse {
  clients: ClientRecord[];
  summary: DashboardSummary;
}

export async function fetchClients(): Promise<ClientsResponse> {
  const res = await fetch("/api/clients");
  if (!res.ok) throw new Error("Failed to load clients");
  return res.json();
}

export async function createClientWithPdf(formData: FormData): Promise<ClientRecord> {
  const res = await fetch("/api/clients", {
    method: "POST",
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to create client");
  return data.client;
}

export async function uploadClientPdfs(clientId: number, files: File[]): Promise<void> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("pdf", file);
  }
  const res = await fetch(`/api/clients/${clientId}/pdf`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) throw new Error("Failed to upload PDF(s)");
}

export async function uploadClientPdf(clientId: number, file: File): Promise<void> {
  return uploadClientPdfs(clientId, [file]);
}

export async function deleteClientPdf(clientId: number, pdfId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/pdfs/${pdfId}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to delete PDF");
}

export async function startClientSession(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/start`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to start session");
}

export async function continueClientSession(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/continue`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to resume session");
}

export async function pauseClientSession(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/pause`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to pause session");
}

export async function stopClientSession(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/stop`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to stop session");
}

export async function restartClientSession(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/restart`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to restart session");
}

export async function requestClientOtp(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/request-otp`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to mark waiting for OTP");
}

export async function submitManualOtp(clientId: number, otp: string): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ otp }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to save OTP");
}

export async function updateClientStatus(
  clientId: number,
  status: ClientStatus,
  statusNote?: string,
): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, statusNote }),
  });
  if (!res.ok) throw new Error("Failed to update status");
}

export async function startBatch(clientIds: number[]): Promise<void> {
  const res = await fetch("/api/batches/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientIds }),
  });
  if (!res.ok) throw new Error("Failed to start batch");
}

export async function deleteClient(clientId: number): Promise<void> {
  const res = await fetch(`/api/clients/${clientId}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to delete client");
}

export async function fetchSmsLogs(clientId: number): Promise<SmsLogRecord[]> {
  const res = await fetch(`/api/clients/${clientId}/sms`);
  if (!res.ok) throw new Error("Failed to load SMS logs");
  const data = await res.json();
  return data.logs;
}
