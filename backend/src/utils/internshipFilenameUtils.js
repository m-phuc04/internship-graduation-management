import path from "path";

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Safely decode a potentially Latin-1 misdecoded UTF-8 filename (common with Multer/Busboy)
 * into clean NFC-normalized UTF-8 without ever double-decoding already valid UTF-8 or ASCII strings.
 *
 * Strictly scoped for Corporate Internship (TTDN) document/report filename handling.
 */
export const decodeOriginalFilename = (rawName) => {
  if (typeof rawName !== "string" || !rawName) {
    return "";
  }

  // Strip any directory components for safety while preserving Vietnamese characters
  const baseName = path.basename(rawName);

  // If the string already contains any character above U+00FF (e.g. Đ, ư, ơ, ệ, ậ),
  // it is already properly decoded Unicode — never reinterpret as Latin-1.
  if (/[^\u0000-\u00ff]/.test(baseName)) {
    return baseName.normalize("NFC");
  }

  // Pure ASCII needs no decoding.
  if (!/[\u0080-\u00ff]/.test(baseName)) {
    return baseName;
  }

  // All code points are in 0x00..0xFF with at least one byte in 0x80..0xFF.
  // Reinterpret those byte values as UTF-8 with fatal: true so genuine Latin-1 text
  // (which is not valid UTF-8 byte sequences) is left untouched.
  try {
    const bytes = Buffer.from(baseName, "latin1");
    const decoded = utf8FatalDecoder.decode(bytes);
    if (decoded && decoded !== baseName) {
      return decoded.normalize("NFC");
    }
  } catch {
    // Not valid UTF-8 bytes — keep original normalized string
  }

  return baseName.normalize("NFC");
};

/**
 * Encode a filename value according to RFC 5987 (for Content-Disposition filename*=UTF-8''...).
 */
export const encodeRFC5987ValueChars = (str) =>
  encodeURIComponent(str)
    .replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\*/g, "%2A");

/**
 * Build an ASCII-safe fallback filename for the legacy `filename="..."` parameter
 * of Content-Disposition (preserving extension, stripping Vietnamese diacritics).
 */
export const toAsciiFallbackFilename = (filename) => {
  const safe = decodeOriginalFilename(filename || "document");
  const ext = path.extname(safe);
  const base = path.basename(safe, ext);

  const asciiBase = base
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, (ch) => (ch === "đ" ? "d" : "D"))
    .replace(/["\r\n\\]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim();

  const asciiExt = ext.replace(/[^a-zA-Z0-9._-]/g, "");
  return `${asciiBase || "document"}${asciiExt}`;
};

/**
 * Build an RFC 6266 / RFC 5987 compliant Content-Disposition header with both
 * an ASCII fallback `filename="..."` and UTF-8 `filename*=UTF-8''...`.
 */
export const buildContentDispositionHeader = (filename, { inline = false } = {}) => {
  const utf8Name = decodeOriginalFilename(filename || "document").replace(/[\r\n]/g, " ");
  const asciiFallback = toAsciiFallbackFilename(utf8Name);
  const encodedUtf8 = encodeRFC5987ValueChars(utf8Name);
  const disposition = inline ? "inline" : "attachment";
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
};

/**
 * Non-destructively normalize fileName (and auto-filled mojibake title) on a TTDN document object
 * before sending it to the frontend, so both newly uploaded and legacy records display properly.
 */
export const normalizeInternshipDocFilenames = (doc) => {
  if (!doc || typeof doc !== "object") return doc;
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };

  if (typeof obj.fileName === "string" && obj.fileName) {
    const decodedFileName = decodeOriginalFilename(obj.fileName);
    if (obj.title && typeof obj.title === "string") {
      const decodedTitle = decodeOriginalFilename(obj.title);
      if (decodedTitle !== obj.title) {
        obj.title = decodedTitle;
      }
    }
    obj.fileName = decodedFileName;
  }

  return obj;
};
