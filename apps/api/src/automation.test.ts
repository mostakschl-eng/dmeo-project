import assert from "node:assert/strict";
import test from "node:test";
import { pickFirstAvailableDate } from "./automation.js";
import {
  createClient,
  deleteClient,
  getClientById,
  getClientByPhone,
  listSmsLogs,
  normalizePhone,
  recordHeartbeat,
  recordOtp,
  updateClientStatus,
} from "./db.js";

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

test("full client lifecycle: create -> heartbeat -> waiting_otp -> manual/app OTP -> completed", () => {
  const testPhone = "01999887766";
  const created = createClient({
    phone: testPhone,
    fullName: "Test Applicant",
    ivacPassword: "test-password-123",
    notes: "",
  });

  try {
    assert.equal(created.status, "created");
    assert.equal(created.appOnline, false);

    // 1. Android heartbeat marks device online
    const online = recordHeartbeat("+8801999887766", "dev-test-1", "1.2.3");
    assert.ok(online);
    assert.equal(online.appOnline, true);
    assert.equal(online.deviceId, "dev-test-1");

    // 2. Move to waiting_otp
    const waiting = updateClientStatus(created.id, "waiting_otp", "Waiting for OTP");
    assert.equal(waiting?.status, "waiting_otp");

    // 3. Record OTP (from Android app or manual paste)
    const otpSaved = recordOtp(testPhone, "654321", "IVAC-BD", "Your OTP is 654321");
    assert.ok(otpSaved);
    assert.equal(otpSaved.client.latestOtp, "654321");
    const logs = listSmsLogs(created.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.otp, "654321");

    // 4. Lookup by phone works
    const fetched = getClientByPhone(testPhone);
    assert.equal(fetched?.id, created.id);

    // 5. Complete with selected date
    const done = updateClientStatus(created.id, "completed", "Booked", "2026-12-06");
    assert.equal(done?.status, "completed");
    assert.equal(done?.selectedDate, "2026-12-06");
    assert.equal(getClientById(created.id)?.selectedDate, "2026-12-06");
  } finally {
    deleteClient(created.id);
  }
});
