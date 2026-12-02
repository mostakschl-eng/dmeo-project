import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startMockPortal } from "./mock-portal.js";

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ivac-automation-test-"));
process.env.IVAC_DATA_DIR = testDataDir;
process.env.IVAC_USE_MEMORY_DB = "true";
test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

const {
  closeSharedBrowser,
  deliverOtpToSession,
  pickFirstAvailableDate,
  startClientSession,
  stopClientSession,
} = await import("./automation.js");
const {
  addClientPdfs,
  createClient,
  deleteClient,
  getClientById,
  getClientByPhone,
  listSmsLogs,
  normalizePhone,
  recordHeartbeat,
  recordOtp,
  updateClientStatus,
} = await import("./db.js");

test("pickFirstAvailableDate picks highest-priority available date or auto-picks first available", () => {
  const preferred = ["2026-12-05", "2026-12-06", "2026-12-08"];
  assert.equal(pickFirstAvailableDate(preferred, ["2026-12-08", "2026-12-06"], "preferred"), "2026-12-06");
  assert.equal(pickFirstAvailableDate(preferred, ["2026-12-05", "2026-12-08"], "preferred"), "2026-12-05");
  assert.equal(pickFirstAvailableDate(preferred, ["2026-12-12"], "preferred"), null);
  assert.equal(pickFirstAvailableDate([], ["2026-12-12", "2026-12-13"], "auto"), "2026-12-12");
  assert.equal(pickFirstAvailableDate(preferred, ["2026-12-12", "2026-12-13"], "auto"), "2026-12-12");
});

test("normalizePhone matches +880 and 017 formats", () => {
  assert.equal(normalizePhone("+8801712345678"), "01712345678");
  assert.equal(normalizePhone("01712345678"), "01712345678");
});

test("full client lifecycle: create -> heartbeat -> waiting_otp -> manual/app OTP -> completed", async () => {
  const testPhone = "01999887766";
  const created = await createClient({
    phone: testPhone,
    fullName: "Test Applicant",
    ivacPassword: "test-password-123",
    slotMode: "auto",
    preferredDates: [],
    notes: "",
  });

  try {
    assert.equal(created.status, "created");
    assert.equal(created.appOnline, false);

    // 1. Android heartbeat marks device online
    const online = await recordHeartbeat("+8801999887766", "dev-test-1", "1.2.3");
    assert.ok(online);
    assert.equal(online.appOnline, true);
    assert.equal(online.deviceId, "dev-test-1");

    // 2. Move to waiting_otp
    const waiting = await updateClientStatus(created.id, "waiting_otp", "Waiting for OTP");
    assert.equal(waiting?.status, "waiting_otp");

    // 3. Record OTP (from Android app or manual paste)
    const otpSaved = await recordOtp(testPhone, "654321", "IVAC-BD", "Your OTP is 654321");
    assert.ok(otpSaved);
    assert.equal(otpSaved.client.latestOtp, "654321");
    const logs = await listSmsLogs(created.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.otp, "654321");

    // 4. Lookup by phone works
    const fetched = await getClientByPhone(testPhone);
    assert.equal(fetched?.id, created.id);

    // 5. Complete with selected date
    const done = await updateClientStatus(created.id, "completed", "Booked", "2026-12-06");
    assert.equal(done?.status, "completed");
    assert.equal(done?.selectedDate, "2026-12-06");
    assert.equal((await getClientById(created.id))?.selectedDate, "2026-12-06");
  } finally {
    await deleteClient(created.id);
  }
});

test("end-to-end Playwright automation completes all steps against demo IVAC portal", async () => {
  const portal = await startMockPortal(0);
  const prevUrl = process.env.IVAC_PORTAL_URL;
  const prevHeadless = process.env.PLAYWRIGHT_HEADLESS;
  process.env.IVAC_PORTAL_URL = portal.url;
  process.env.PLAYWRIGHT_HEADLESS = "true";

  const dummyPdfPath = path.join(os.tmpdir(), `ivac-demo-${Date.now()}.pdf`);
  fs.writeFileSync(dummyPdfPath, "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

  const created = await createClient({
    phone: "01711223344",
    fullName: "Demo Applicant",
    ivacPassword: "demo-password",
    slotMode: "auto",
    preferredDates: [],
    notes: "e2e demo test",
  });
  await addClientPdfs(created.id, [{ originalName: "webfile.pdf", storedPath: dummyPdfPath }]);

  try {
    const sessionPromise = startClientSession(created.id);

    // Wait for waiting_otp and deliver 6-digit OTP
    let otpDelivered = false;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const current = await getClientById(created.id);
      if (!otpDelivered && current?.status === "waiting_otp") {
        otpDelivered = deliverOtpToSession(created.id, "482910");
      }
      if (current?.status === "manual_action" && current.statusNote?.includes("Step 9/9")) {
        break;
      }
      if (current?.status === "failed") {
        throw new Error(`Automation failed: ${current.statusNote}`);
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    const finalClient = await getClientById(created.id);
    assert.equal(
      finalClient?.status,
      "manual_action",
      `Expected manual_action at Step 9/9, got ${finalClient?.status} (${finalClient?.statusNote})`,
    );
    assert.ok(finalClient?.statusNote?.includes("Step 9/9"), `Unexpected note: ${finalClient?.statusNote}`);

    assert.equal(portal.state.popupsClosedPreLogin, 2);
    assert.equal(portal.state.signedInPhone, "01711223344");
    assert.equal(portal.state.otpSubmitted, "482910");
    assert.equal(portal.state.popupsClosedPostLogin, 2);
    assert.equal(portal.state.tookAppointment, true);
    assert.equal(portal.state.clickedNextStep, true);
    assert.equal(portal.state.clickedConfirmAndContinue, true);
    assert.equal(portal.state.uploadedFiles.length, 1);
    assert.equal(portal.state.clickedConfirmInfo, true);
    assert.equal(portal.state.clickedSaveAndContinue, true);
    assert.equal(portal.state.selectedCenter, "IVAC, CHITTAGONG");
    assert.equal(portal.state.clickedConfirmCenter, true);
    assert.deepEqual(portal.state.triedDates, ["15", "16"]);
    assert.equal(portal.state.reachedPayment, true);

    await stopClientSession(created.id);
    await sessionPromise;
  } finally {
    await stopClientSession(created.id).catch(() => undefined);
    await closeSharedBrowser().catch(() => undefined);
    await deleteClient(created.id);
    fs.rmSync(dummyPdfPath, { force: true });
    await portal.close();
    if (prevUrl === undefined) delete process.env.IVAC_PORTAL_URL;
    else process.env.IVAC_PORTAL_URL = prevUrl;
    if (prevHeadless === undefined) delete process.env.PLAYWRIGHT_HEADLESS;
    else process.env.PLAYWRIGHT_HEADLESS = prevHeadless;
  }
});
