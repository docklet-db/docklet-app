import { expect, test } from "nsh/test";
import { bytesToBase64, decodeUtf8Preview, detectBinaryFormat, formatByteLength, formatHexDump } from "./ValueViewer";

test("detectBinaryFormat recognizes PNG, JPEG, PDF, ZIP, GZIP, and 16-byte RAW/UUID payloads", () => {
  expect(detectBinaryFormat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).label).toBe("PNG 图片");
  expect(detectBinaryFormat([0xff, 0xd8, 0xff, 0xe0]).label).toBe("JPEG 图片");
  expect(detectBinaryFormat([0x25, 0x50, 0x44, 0x46, 0x2d]).label).toBe("PDF 文档");
  expect(detectBinaryFormat([0x50, 0x4b, 0x03, 0x04]).label).toBe("ZIP 压缩包");
  expect(detectBinaryFormat([0x1f, 0x8b, 0x08]).label).toBe("GZIP 数据");
  expect(detectBinaryFormat(new Array(16).fill(0xab)).label).toBe("16B RAW / UUID");
  expect(detectBinaryFormat([0x01, 0x02, 0x03]).ext).toBe("bin");
});

test("formatByteLength, bytesToBase64, formatHexDump, and decodeUtf8Preview format binary cells accurately", () => {
  expect(formatByteLength(16)).toBe("16 B");
  expect(formatByteLength(2048)).toBe("2.0 KB");

  const hello = [0x48, 0x65, 0x6c, 0x6c, 0x6f];
  expect(bytesToBase64(hello)).toBe("SGVsbG8=");

  const dump = formatHexDump([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x00, 0xff]);
  expect(dump.text).toContain("00000000");
  expect(dump.text).toContain("48 65 6C 6C 6F 00 FF");
  expect(dump.text).toContain("|Hello..");

  const utf8 = decodeUtf8Preview([0xe4, 0xb8, 0xad, 0xe6, 0x96, 0x87]);
  expect(utf8.truncated).toBe(false);
  expect(utf8.text).toBe("中文");
});
