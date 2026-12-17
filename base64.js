// UTF-8 and Base64 helpers implemented in plain ES2022 so they run in QuickJS.

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const B64_LOOKUP = (() => {
  const table = {};
  for (let i = 0; i < B64_ALPHABET.length; i += 1) {
    table[B64_ALPHABET[i]] = i;
  }
  return table;
})();

/**
 * Encodes a JavaScript string to UTF-8 bytes.
 * @param {string} text
 * @returns {number[]}
 */
export function utf8Encode(text) {
  const out = [];
  const value = String(text ?? "");
  for (let i = 0; i < value.length; i += 1) {
    let codePoint = value.codePointAt(i);
    if (codePoint > 0xffff) {
      i += 1;
    } else if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      codePoint = 0xfffd;
    }
    if (codePoint < 0x80) {
      out.push(codePoint);
    } else if (codePoint < 0x800) {
      out.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      out.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      out.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return out;
}

/**
 * Decodes UTF-8 bytes to a JavaScript string. Invalid sequences become U+FFFD.
 * @param {number[] | Uint8Array} bytes
 * @returns {string}
 */
export function utf8Decode(bytes) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const first = bytes[i] & 0xff;
    if (first < 0x80) {
      out += String.fromCharCode(first);
      i += 1;
      continue;
    }
    let needed = 0;
    let codePoint = 0;
    if ((first & 0xe0) === 0xc0) {
      needed = 1;
      codePoint = first & 0x1f;
    } else if ((first & 0xf0) === 0xe0) {
      needed = 2;
      codePoint = first & 0x0f;
    } else if ((first & 0xf8) === 0xf0) {
      needed = 3;
      codePoint = first & 0x07;
    } else {
      out += "\ufffd";
      i += 1;
      continue;
    }
    if (i + needed >= bytes.length) {
      out += "\ufffd";
      break;
    }
    let valid = true;
    for (let k = 1; k <= needed; k += 1) {
      const next = bytes[i + k] & 0xff;
      if ((next & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      codePoint = (codePoint << 6) | (next & 0x3f);
    }
    if (!valid || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      out += "\ufffd";
      i += 1;
      continue;
    }
    out += String.fromCodePoint(codePoint);
    i += needed + 1;
  }
  return out;
}

/**
 * UTF-8 byte length (not UTF-16 code units).
 * @param {string} text
 * @returns {number}
 */
export function utf8ByteLength(text) {
  return utf8Encode(text).length;
}

/**
 * @param {number[] | Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] & 0xff;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] & 0xff : 0;
    const b2 = has2 ? bytes[i + 2] & 0xff : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += has1 ? B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += has2 ? B64_ALPHABET[b2 & 0x3f] : "=";
  }
  return out;
}

/**
 * @param {string} input
 * @returns {number[]}
 */
export function base64ToBytes(input) {
  const clean = String(input ?? "").replace(/\s+/g, "");
  if (!clean) return [];
  if (clean.length % 4 !== 0) {
    throw new Error("Invalid base64 length");
  }
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean[i];
    const c1 = clean[i + 1];
    const c2 = clean[i + 2];
    const c3 = clean[i + 3];
    const pad2 = c2 === "=";
    const pad3 = c3 === "=";
    if (c0 === "=" || c1 === "=" || (pad2 && !pad3) || (i + 4 < clean.length && (pad2 || pad3))) {
      throw new Error("Invalid base64 padding");
    }
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    const v2 = pad2 ? 0 : B64_LOOKUP[c2];
    const v3 = pad3 ? 0 : B64_LOOKUP[c3];
    if (v0 === undefined || v1 === undefined || (c2 !== "=" && v2 === undefined) || (c3 !== "=" && v3 === undefined)) {
      throw new Error("Invalid base64 character");
    }
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    bytes.push((n >> 16) & 0xff);
    if (!pad2) bytes.push((n >> 8) & 0xff);
    if (!pad3) bytes.push(n & 0xff);
  }
  return bytes;
}

/**
 * @param {string} text
 * @returns {string}
 */
export function base64EncodeText(text) {
  return bytesToBase64(utf8Encode(text));
}

/**
 * @param {string} input
 * @returns {string}
 */
export function base64DecodeText(input) {
  return utf8Decode(base64ToBytes(input));
}
