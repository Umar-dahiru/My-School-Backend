/**
 * A small ZIP file writer (no extra packages needed).
 *
 *   const zip = createZip([{ name: 'JSS 1A/Ada.pdf', data: buffer }, ...]);
 *   res.send(zip);
 *
 * Files are compressed with deflate when that makes them smaller.
 * Names are saved as UTF-8, so Arabic and other letters are kept.
 */
import { deflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    table[n] = c >>> 0;
  }

  return table;
})();


export function crc32(buffer) {
  let crc = 0xffffffff;

  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}


// ZIP stores time as two 16-bit numbers (local time, 2-second steps, from 1980).
function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());

  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}


/** A name that is safe inside a ZIP: no drive letters, no "..", no odd characters. */
export function safeEntryName(name) {
  const parts = String(name || 'file')
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim())
    .filter((part) => part && part !== '.' && part !== '..');

  return parts.join('/').slice(0, 180) || 'file';
}


/** Give repeated names a number: "Ada.pdf", "Ada (2).pdf", "Ada (3).pdf" */
export function uniqueNames(names) {
  const used = new Map();

  return names.map((name) => {
    const key = name.toLowerCase();
    const count = (used.get(key) || 0) + 1;

    used.set(key, count);

    if (count === 1) return name;

    const dot = name.lastIndexOf('.');
    const slash = name.lastIndexOf('/');

    return dot > slash + 1
      ? `${name.slice(0, dot)} (${count})${name.slice(dot)}`
      : `${name} (${count})`;
  });
}


/**
 * entries: [{ name, data: Buffer, modified?: Date }]
 * Returns the whole ZIP file as a Buffer.
 */
export function createZip(entries) {
  if (entries.length > 65000) {
    throw new Error('Too many files for one ZIP.');
  }

  const names = uniqueNames(entries.map((entry) => safeEntryName(entry.name)));
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  entries.forEach((entry, index) => {
    const nameBytes = Buffer.from(names[index], 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const deflated = raw.length > 0 ? deflateRawSync(raw) : raw;
    const useDeflate = raw.length > 0 && deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const stamp = dosDateTime(entry.modified || new Date());

    const local = Buffer.alloc(30);

    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);            // version needed
    local.writeUInt16LE(0x0800, 6);        // names are UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);

    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);          // version made by
    central.writeUInt16LE(20, 6);          // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, nameBytes, body);
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + body.length;
  });

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);

  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, end]);
}
