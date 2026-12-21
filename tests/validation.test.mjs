import test from "node:test";
import assert from "node:assert/strict";
import { isValidDate } from "../lambdas/addReminder/validation.mjs";
import { getAllowedImageExtension, isValidUploadSize } from "../lambdas/getUploadUrl/validation.mjs";
import { isSupportedImageBuffer } from "../lambdas/processReceiptOCR/validation.mjs";

test("date validation accepts real ISO dates only", () => {
  assert.equal(isValidDate("2026-12-21"), true);
  assert.equal(isValidDate("2026-02-29"), false);
  assert.equal(isValidDate("2024-02-29"), true);
  assert.equal(isValidDate("21-12-2026"), false);
  assert.equal(isValidDate(null), false);
});

test("upload validation allows only supported image MIME types", () => {
  assert.equal(getAllowedImageExtension("image/jpeg"), "jpg");
  assert.equal(getAllowedImageExtension("image/png"), "png");
  assert.equal(getAllowedImageExtension("image/webp"), "webp");
  assert.equal(getAllowedImageExtension("image/svg+xml"), null);
  assert.equal(getAllowedImageExtension("text/html"), null);
});

test("upload size validation enforces positive configured limit", () => {
  assert.equal(isValidUploadSize(1024, 5 * 1024 * 1024), true);
  assert.equal(isValidUploadSize(0, 5 * 1024 * 1024), false);
  assert.equal(isValidUploadSize(5 * 1024 * 1024 + 1, 5 * 1024 * 1024), false);
  assert.equal(isValidUploadSize("1024", 5 * 1024 * 1024), false);
});

test("OCR signature validation accepts JPEG, PNG and WebP headers", () => {
  assert.equal(isSupportedImageBuffer(Buffer.from([0xff, 0xd8, 0xff, 0x00])), true);
  assert.equal(isSupportedImageBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
  assert.equal(isSupportedImageBuffer(Buffer.from("RIFFxxxxWEBP")), true);
  assert.equal(isSupportedImageBuffer(Buffer.from("<html>")), false);
});
