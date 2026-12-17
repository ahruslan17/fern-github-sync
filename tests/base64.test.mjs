import test from "node:test";
import assert from "node:assert/strict";
import {
  base64DecodeText,
  base64EncodeText,
  base64ToBytes,
  bytesToBase64,
  utf8ByteLength,
  utf8Decode,
  utf8Encode,
} from "../base64.js";

test("UTF-8 and Base64 roundtrip ASCII, Russian, CJK and emoji", () => {
  const samples = [
    "",
    "hello world",
    "Привет, мир! Ëжик",
    "中文测试 · 繁體",
    "emoji 🚀📦✨ and combining e\u0301",
    'quotes "\\"\n\t',
  ];
  for (const sample of samples) {
    const encoded = base64EncodeText(sample);
    assert.equal(base64DecodeText(encoded), sample);
    assert.equal(utf8Decode(utf8Encode(sample)), sample);
    assert.ok(utf8ByteLength(sample) >= sample.length);
  }
});

test("Base64 matches known vectors and ignores whitespace", () => {
  assert.equal(base64EncodeText("Man"), "TWFu");
  assert.equal(base64EncodeText("Ma"), "TWE=");
  assert.equal(base64EncodeText("M"), "TQ==");
  assert.equal(base64DecodeText("SGVs\nbG8="), "Hello");
  assert.equal(bytesToBase64([0, 1, 2, 250, 255]), "AAEC+v8=");
  assert.deepEqual(base64ToBytes("AAEC+v8="), [0, 1, 2, 250, 255]);
});

test("Base64 rejects malformed input", () => {
  assert.throws(() => base64ToBytes("abc"));
  assert.throws(() => base64ToBytes("ab=c"));
  assert.throws(() => base64ToBytes("!!!!"));
  assert.throws(() => base64ToBytes("AAAA===="));
});

test("UTF-8 decoder replaces invalid bytes", () => {
  assert.equal(utf8Decode([0xff, 0x61]), "\ufffda");
});
