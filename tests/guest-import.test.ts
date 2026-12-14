import assert from "node:assert/strict";
import test from "node:test";

import { readFileSync } from "node:fs";

import {
  deduplicateGuestImport,
  normalizeGuestImportRows,
  parseGuestCsv,
  type NormalizedGuestImport,
} from "../src/lib/guest-import";
import { guestBulkSchema, isValidGuestEmail } from "../src/lib/validations";

test("CSV import accepts a header and quoted names without creating a fake guest", () => {
  const result = parseGuestCsv([
    "Name,Email",
    '"Ashley, Cameron",CAMERON@example.com',
    "Jordan Lee,jordan@example.com",
  ].join("\r\n"));

  assert.deepEqual(result.guests, [
    { name: "Ashley, Cameron", email: "cameron@example.com" },
    { name: "Jordan Lee", email: "jordan@example.com" },
  ]);
  assert.deepEqual(result.issues, []);
});

test("CSV import keeps valid rows and reports invalid rows instead of failing the whole import", () => {
  const result = parseGuestCsv([
    "Valid Guest,valid@example.com",
    "Broken Email,not-an-email",
    ",missing-name@example.com",
    "Name Only",
  ].join("\n"));

  assert.deepEqual(result.guests, [
    { name: "Valid Guest", email: "valid@example.com" },
    { name: "Name Only", email: "" },
  ]);
  assert.deepEqual(result.issues, [
    { row: 2, message: "Enter a valid email address or leave it blank." },
    { row: 3, message: "Guest name is required." },
  ]);
});

test("CSV import skips duplicate emails already present or repeated in the same upload", () => {
  const result = parseGuestCsv(
    [
      "Existing Person,EXISTING@example.com",
      "First New,new@example.com",
      "Second New,NEW@example.com",
    ].join("\n"),
    [{ name: "Existing", email: "existing@example.com" }],
  );

  assert.deepEqual(result.guests, [{ name: "First New", email: "new@example.com" }]);
  assert.deepEqual(result.issues, [
    { row: 1, message: "Email existing@example.com is already on the guest list." },
    { row: 3, message: "Email new@example.com is repeated in this import." },
  ]);
});

test("server import deduplicates normalized email and phone contacts within one batch", () => {
  const candidates: NormalizedGuestImport[] = [
    { name: "Email First", email: "person@example.com", phone: null, notes: null },
    { name: "Email Again", email: "PERSON@example.com", phone: null, notes: null },
    { name: "Phone First", email: null, phone: "+14165550100", notes: null },
    { name: "Phone Again", email: null, phone: "+14165550100", notes: null },
  ];

  const result = deduplicateGuestImport(candidates, []);

  assert.deepEqual(result.accepted.map((guest) => guest.name), ["Email First", "Phone First"]);
  assert.deepEqual(result.duplicates, [
    { name: "Email Again", reason: "Email PERSON@example.com is already on this guest list" },
    { name: "Phone Again", reason: "Phone +14165550100 is already on this guest list" },
  ]);
});

test("CSV import reads columns by header in any order, with phone and notes", () => {
  const result = parseGuestCsv([
    "Email,Phone,Name,Notes",
    "sam@example.com,416-555-0100,Sam Lee,Vegetarian",
    ",+14165550101,Ari Cole,",
  ].join("\n"));

  assert.deepEqual(result.guests, [
    { name: "Sam Lee", email: "sam@example.com", phone: "416-555-0100", notes: "Vegetarian" },
    { name: "Ari Cole", email: "", phone: "+14165550101" },
  ]);
  assert.deepEqual(result.issues, []);
});

test("CSV import without a header reads name, email, phone, notes in that order", () => {
  const result = parseGuestCsv("Sam Lee,sam@example.com,416-555-0100,VIP");
  assert.deepEqual(result.guests, [{ name: "Sam Lee", email: "sam@example.com", phone: "416-555-0100", notes: "VIP" }]);
});

test("server import drops one bad email or phone for its row instead of failing the batch", () => {
  const checkPhone = (phone: string) => (phone.startsWith("+1")
    ? { valid: true, formatted: phone }
    : { valid: false, error: "Invalid phone number format" });
  const result = normalizeGuestImportRows([
    { name: "Good", email: "GOOD@example.com", phone: "+14165550100" },
    { name: "Bad Email", email: "not-an-email", phone: "+14165550101" },
    { name: "Bad Phone", email: "", phone: "12", notes: " hi " },
  ], checkPhone);

  assert.deepEqual(result.guests, [
    { name: "Good", email: "good@example.com", phone: "+14165550100", notes: null },
    { name: "Bad Email", email: null, phone: "+14165550101", notes: null },
    { name: "Bad Phone", email: null, phone: null, notes: "hi" },
  ]);
  assert.deepEqual(result.errors.map((e) => e.index), [1, 2]);
});

test("the bulk schema no longer rejects a whole import for one bad email", () => {
  assert.equal(guestBulkSchema.safeParse([{ name: "A", email: "nope" }, { name: "B", email: "b@example.com" }]).success, true);
  assert.equal(isValidGuestEmail("nope"), false);
  assert.equal(isValidGuestEmail("b@example.com"), true);
});

test("the guest list's CSV import uses the shared header-aware parser", () => {
  const modal = readFileSync(new URL("../src/components/guests/ImportCSVModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /parseGuestCsv\(/);
  assert.doesNotMatch(modal, /const \[name, email, phone, notes\] = fields/);
  assert.doesNotMatch(modal, /\+ guests\)/);
});

test("replacing the CSV file never imports the previous file's rows", () => {
  const modal = readFileSync(new URL("../src/components/guests/ImportCSVModal.tsx", import.meta.url), "utf8");
  // A new pick clears the cached rows and blocks Import until it is read.
  assert.match(modal, /const thisRead = \+\+readId\.current;\s*setFile\(selectedFile\);\s*setParsed\(\[\]\);/);
  assert.match(modal, /if \(thisRead !== readId\.current\) return;/);
  assert.match(modal, /disabled=\{!file \|\| reading \|\| parsed\.length === 0\}/);
});
