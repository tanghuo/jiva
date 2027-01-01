import assert from "node:assert/strict";
import { crc32 } from "node:zlib";

// Read central directory records and verify each local record's bytes and CRC.
export function unzip(buffer) {
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054b50);
  const result = new Map();
  let pos = buffer.readUInt32LE(end + 16);
  for (let n = 0; n < buffer.readUInt16LE(end + 10); n++) {
    assert.equal(buffer.readUInt32LE(pos), 0x02014b50);
    const size = buffer.readUInt32LE(pos + 24), start = buffer.readUInt32LE(pos + 42);
    const nameLength = buffer.readUInt16LE(pos + 28);
    const name = buffer.subarray(pos + 46, pos + 46 + nameLength).toString();
    assert.equal(buffer.readUInt32LE(start), 0x04034b50);
    const dataStart = start + 30 + buffer.readUInt16LE(start + 26);
    const bytes = buffer.subarray(dataStart, dataStart + size);
    assert.equal(crc32(bytes), buffer.readUInt32LE(pos + 16));
    assert.equal(result.has(name), false, "duplicate ZIP path");
    result.set(name, bytes.toString());
    pos += 46 + nameLength;
  }
  return result;
}
