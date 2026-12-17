/* ==========================================================================
   RAMRIL MUSIC — Self-contained ZIP Utility (Zero External Dependencies)
   - Writer: STORE (method 0) — ideal for already-compressed audio files,
     fast and low-memory on Android devices.
   - Reader: Supports STORE (method 0) and DEFLATE (method 8 via native
     DecompressionStream when available).
   ========================================================================== */

(function (global) {
  'use strict';

  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');

  function crc32Update(crc, bytes) {
    let c = (crc ^ 0xFFFFFFFF) >>> 0;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  async function computeCrc32FromBlob(blob) {
    if (blob.stream && typeof blob.stream === 'function') {
      const reader = blob.stream().getReader();
      let crc = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length) {
          crc = crc32Update(crc, value);
        }
      }
      return crc >>> 0;
    }
    const buf = new Uint8Array(await blob.arrayBuffer());
    return crc32Update(0, buf);
  }

  function toDosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2));
    return { dosDate, dosTime };
  }

  /**
   * Build a ZIP Blob from an array of entries:
   * [{ name: 'path/file.ext', data: Blob | Uint8Array | string }]
   * Returns a Promise<Blob>.
   */
  async function createZip(entries, options) {
    const onProgress = options && typeof options.onProgress === 'function' ? options.onProgress : null;
    const { dosDate, dosTime } = toDosDateTime(new Date());
    const parts = [];
    const centralRecords = [];
    let offset = 0;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const nameBytes = encoder.encode(String(entry.name).replace(/\\/g, '/').replace(/^\/+/, ''));

      let payloadBlob;
      let crc = 0;
      let size = 0;

      if (entry.data instanceof Blob) {
        payloadBlob = entry.data;
        size = payloadBlob.size;
        crc = await computeCrc32FromBlob(payloadBlob);
      } else if (entry.data instanceof Uint8Array) {
        payloadBlob = new Blob([entry.data]);
        size = entry.data.byteLength;
        crc = crc32Update(0, entry.data);
      } else {
        const textBytes = encoder.encode(String(entry.data));
        payloadBlob = new Blob([textBytes]);
        size = textBytes.byteLength;
        crc = crc32Update(0, textBytes);
      }

      if (size > 0xFFFFFFFF || offset > 0xFFFFFFFF) {
        throw new Error('ZIP vượt quá giới hạn 4GB (ZIP32). Hãy chia nhỏ bản sao lưu.');
      }

      // Local File Header (30 bytes + filename)
      const localHeader = new ArrayBuffer(30);
      const lhv = new DataView(localHeader);
      lhv.setUint32(0, 0x04034b50, true); // Signature
      lhv.setUint16(4, 20, true);         // Version needed (2.0)
      lhv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
      lhv.setUint16(8, 0, true);          // Method: STORE (0)
      lhv.setUint16(10, dosTime, true);
      lhv.setUint16(12, dosDate, true);
      lhv.setUint32(14, crc >>> 0, true);
      lhv.setUint32(18, size, true);      // Compressed size
      lhv.setUint32(22, size, true);      // Uncompressed size
      lhv.setUint16(26, nameBytes.length, true);
      lhv.setUint16(28, 0, true);         // Extra field length

      parts.push(localHeader, nameBytes, payloadBlob);

      // Central Directory Record (46 bytes + filename)
      const cdHeader = new ArrayBuffer(46);
      const cdv = new DataView(cdHeader);
      cdv.setUint32(0, 0x02014b50, true); // Signature
      cdv.setUint16(4, 20, true);         // Version made by
      cdv.setUint16(6, 20, true);         // Version needed
      cdv.setUint16(8, 0x0800, true);     // UTF-8 flag
      cdv.setUint16(10, 0, true);         // Method: STORE
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc >>> 0, true);
      cdv.setUint32(20, size, true);
      cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);         // Extra length
      cdv.setUint16(32, 0, true);         // Comment length
      cdv.setUint16(34, 0, true);         // Disk number
      cdv.setUint16(36, 0, true);         // Internal attrs
      cdv.setUint32(38, 0, true);         // External attrs
      cdv.setUint32(42, offset, true);    // Local header offset

      centralRecords.push(cdHeader, nameBytes);
      offset += 30 + nameBytes.length + size;

      if (onProgress) {
        onProgress(i + 1, entries.length, entry.name);
      }

      // Yield briefly to keep UI responsive on mobile
      await new Promise((r) => setTimeout(r, 0));
    }

    const cdStartOffset = offset;
    let cdSize = 0;
    for (const part of centralRecords) {
      cdSize += part.byteLength;
      parts.push(part);
    }

    // End of Central Directory Record (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStartOffset, true);
    ev.setUint16(20, 0, true);
    parts.push(eocd);

    return new Blob(parts, { type: 'application/zip' });
  }

  /**
   * Open a ZIP Blob/File for lazy entry reading.
   * Returns { entries: Map<string, EntryInfo>, getBlob(name, mimeType), getText(name) }
   */
  async function readZip(zipBlob) {
    if (!zipBlob || zipBlob.size < 22) {
      throw new Error('File ZIP không hợp lệ hoặc bị rỗng.');
    }

    const searchLen = Math.min(zipBlob.size, 65557);
    const tailStart = zipBlob.size - searchLen;
    const tailBuf = new Uint8Array(await zipBlob.slice(tailStart, zipBlob.size).arrayBuffer());
    const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength);

    let eocdPos = -1;
    for (let i = tailBuf.length - 22; i >= 0; i--) {
      if (tailView.getUint32(i, true) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }

    if (eocdPos === -1) {
      throw new Error('Không tìm thấy cấu trúc ZIP hợp lệ (End of Central Directory).');
    }

    const totalEntries = tailView.getUint16(eocdPos + 10, true);
    const cdSize = tailView.getUint32(eocdPos + 12, true);
    const cdOffset = tailView.getUint32(eocdPos + 16, true);

    if (cdOffset + cdSize > zipBlob.size) {
      throw new Error('Cấu trúc thư mục trong file ZIP bị lỗi hoặc bị cắt cụt.');
    }

    const cdBuf = new Uint8Array(await zipBlob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
    const cdView = new DataView(cdBuf.buffer, cdBuf.byteOffset, cdBuf.byteLength);
    const entries = new Map();

    let pos = 0;
    for (let i = 0; i < totalEntries; i++) {
      if (pos + 46 > cdBuf.length || cdView.getUint32(pos, true) !== 0x02014b50) {
        throw new Error('Danh sách file bên trong ZIP không hợp lệ.');
      }

      const method = cdView.getUint16(pos + 10, true);
      const crc = cdView.getUint32(pos + 16, true);
      const compSize = cdView.getUint32(pos + 20, true);
      const uncompSize = cdView.getUint32(pos + 24, true);
      const nameLen = cdView.getUint16(pos + 28, true);
      const extraLen = cdView.getUint16(pos + 30, true);
      const commentLen = cdView.getUint16(pos + 32, true);
      const localHeaderOffset = cdView.getUint32(pos + 42, true);

      const name = decoder.decode(cdBuf.subarray(pos + 46, pos + 46 + nameLen));
      entries.set(name, {
        name,
        method,
        crc,
        compSize,
        uncompSize,
        localHeaderOffset
      });

      pos += 46 + nameLen + extraLen + commentLen;
    }

    async function getBlob(name, mimeType) {
      const info = entries.get(name);
      if (!info) {
        throw new Error(`Không tìm thấy file trong bản sao lưu: ${name}`);
      }

      const lhBuf = new Uint8Array(
        await zipBlob.slice(info.localHeaderOffset, info.localHeaderOffset + 30).arrayBuffer()
      );
      if (lhBuf.length < 30) {
        throw new Error(`Dữ liệu header bị lỗi cho file: ${name}`);
      }
      const lhv = new DataView(lhBuf.buffer, lhBuf.byteOffset, lhBuf.byteLength);
      if (lhv.getUint32(0, true) !== 0x04034b50) {
        throw new Error(`Chữ ký local header không hợp lệ: ${name}`);
      }

      const nameLen = lhv.getUint16(26, true);
      const extraLen = lhv.getUint16(28, true);
      const dataStart = info.localHeaderOffset + 30 + nameLen + extraLen;
      const dataEnd = dataStart + info.compSize;

      if (dataEnd > zipBlob.size) {
        throw new Error(`File bị thiếu dữ liệu trong bản sao lưu: ${name}`);
      }

      const rawSlice = zipBlob.slice(dataStart, dataEnd, mimeType || 'application/octet-stream');

      if (info.method === 0) {
        return rawSlice;
      }

      if (info.method === 8) {
        if (typeof DecompressionStream !== 'function') {
          throw new Error('Trình duyệt không hỗ trợ giải nén DEFLATE. Hãy dùng file backup tạo bởi RAMRIL MUSIC.');
        }
        const stream = rawSlice.stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const resp = new Response(stream);
        const outBuf = await resp.arrayBuffer();
        return new Blob([outBuf], { type: mimeType || 'application/octet-stream' });
      }

      throw new Error(`Phương thức nén ZIP không được hỗ trợ (${info.method}) cho file: ${name}`);
    }

    async function getText(name) {
      const blob = await getBlob(name, 'text/plain;charset=utf-8');
      return blob.text();
    }

    return { entries, getBlob, getText };
  }

  global.RamrilZip = {
    createZip,
    readZip
  };
})(window);
