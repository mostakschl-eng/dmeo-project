import assert from "node:assert/strict";
import test from "node:test";
import { parseManualOtp } from "../src/manual-otp.ts";

test("converts a pasted six-word sequence and preserves leading zeroes", () => {
  assert.equal(parseManualOtp("Test message.\nZero_Three_Four_Five_Six_Seven ."), "034567");
  assert.equal(parseManualOtp("tWo_THREE_Four_five_Six_seven"), "234567");
});

test("accepts an already numeric code without stripping unrelated characters", () => {
  assert.equal(parseManualOtp(" 0042 "), "0042");
  assert.equal(parseManualOtp("01234567"), "01234567");
  assert.equal(parseManualOtp("Visa status: file TESTA1234C56."), null);
  assert.equal(parseManualOtp("123456789"), null);
});

test("rejects partial, ambiguous, and overlong word sequences", () => {
  assert.equal(parseManualOtp("One_Two_Three_Four_Five"), null);
  assert.equal(parseManualOtp("One_Two_Three_Four_Five_Six_Seven"), null);
  assert.equal(parseManualOtp("Two_Three_Four_Five_Six_Seven_Unknown"), null);
  assert.equal(parseManualOtp("One_Two_Three_Four_Five_Six or Two_Three_Four_Five_Six_Seven"), null);
});
