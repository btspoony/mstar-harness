import { gunzipSync, gzipSync } from "node:zlib";
import { tryNormalizeBundlePath } from "./paths.js";
import { ArtifactBundleError } from "./types.js";

export type TarInputFile = Readonly<{ path: string; data: Uint8Array }>;

export type TarOutputFile = Readonly<{ path: string; data: Buffer }>;

export type TarReadResult =
  | Readonly<{ ok: true; files: readonly TarOutputFile[] }>
  | Readonly<{ ok: false; reason: string; path?: string }>;

const BLOCK_SIZE = 512;
const ZERO_BLOCK = Buffer.alloc(BLOCK_SIZE);
const ARCHIVE_LIMITS_RECOVERY =
  "Remove or split input files so the bundle fits the archive entry and uncompressed-size limits, then rerun `mstar artifact pack --out <path>`.";

/** Decompression caps: an archive over either limit is refused as archive-unsafe. */
export const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 4096;

function splitUstarName(path: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(path, "utf8") <= 100) return { name: path, prefix: "" };
  const segments = path.split("/");
  for (let index = segments.length - 1; index > 0; index -= 1) {
    const prefix = segments.slice(0, index).join("/");
    const name = segments.slice(index).join("/");
    if (Buffer.byteLength(prefix, "utf8") <= 155 && Buffer.byteLength(name, "utf8") <= 100) {
      return { name, prefix };
    }
  }
  return null;
}

function writeOctal(buffer: Buffer, offset: number, length: number, value: number): void {
  const text = value.toString(8).padStart(length - 1, "0");
  if (text.length > length - 1) throw new Error(`tar field overflow at offset ${offset}`);
  buffer.write(text, offset, length - 1, "ascii");
  buffer[offset + length - 1] = 0;
}

function buildHeader(path: string, size: number): Buffer {
  const split = splitUstarName(path);
  if (split === null) {
    throw new ArtifactBundleError(
      "archive-path-unsupported",
      `bundle path cannot be represented in a ustar archive header: ${path}`,
      "Shorten or rename the long input path so every bundle path fits a ustar header, then rerun `mstar artifact pack --out <path>`.",
    );
  }
  const header = Buffer.alloc(BLOCK_SIZE);
  header.write(split.name, 0, 100, "utf8");
  writeOctal(header, 100, 8, 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header.write("0", 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  writeOctal(header, 329, 8, 0);
  writeOctal(header, 337, 8, 0);
  if (split.prefix.length > 0) header.write(split.prefix, 345, 155, "utf8");
  let checksum = 0;
  for (let index = 0; index < BLOCK_SIZE; index += 1) checksum += header[index]!;
  header.write(checksum.toString(8).padStart(6, "0"), 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/** Encode regular-file entries into a gzip-compressed ustar archive. */
export function encodeTarGz(files: readonly TarInputFile[]): Buffer {
  if (files.length > MAX_ARCHIVE_ENTRIES) {
    throw new ArtifactBundleError("archive-limits", `bundle exceeds the ${MAX_ARCHIVE_ENTRIES}-entry limit`, ARCHIVE_LIMITS_RECOVERY);
  }
  const chunks: Buffer[] = [];
  let uncompressedBytes = BLOCK_SIZE * 2;
  for (const file of files) {
    const data = Buffer.from(file.data);
    uncompressedBytes += BLOCK_SIZE + Math.ceil(data.length / BLOCK_SIZE) * BLOCK_SIZE;
    if (uncompressedBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new ArtifactBundleError("archive-limits", `bundle exceeds the ${MAX_ARCHIVE_UNCOMPRESSED_BYTES}-byte uncompressed limit`, ARCHIVE_LIMITS_RECOVERY);
    }
    chunks.push(buildHeader(file.path, data.length), data);
    const padding = (BLOCK_SIZE - (data.length % BLOCK_SIZE)) % BLOCK_SIZE;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(ZERO_BLOCK, ZERO_BLOCK);
  return gzipSync(Buffer.concat(chunks));
}

function cString(block: Buffer, offset: number, length: number): string {
  const field = block.subarray(offset, offset + length);
  const nul = field.indexOf(0);
  return field.subarray(0, nul === -1 ? field.length : nul).toString("utf8");
}

function parseOctal(block: Buffer, offset: number, length: number): number | null {
  const text = cString(block, offset, length).trim();
  if (text === "") return 0;
  if (!/^[0-7]+$/.test(text)) return null;
  return parseInt(text, 8);
}

function isZeroBlock(block: Buffer): boolean {
  for (let index = 0; index < block.length; index += 1) {
    if (block[index] !== 0) return false;
  }
  return true;
}

function headerChecksum(block: Buffer): number {
  let sum = 0;
  for (let index = 0; index < BLOCK_SIZE; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : block[index]!;
  }
  return sum;
}

/** Parse a gzip-compressed ustar archive, refusing symlinks, hardlinks, non-regular files, and escapes. */
export function decodeTarGz(archive: Buffer): TarReadResult {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_ARCHIVE_UNCOMPRESSED_BYTES });
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ERR_BUFFER_TOO_LARGE") {
      return { ok: false, reason: `archive exceeds the ${MAX_ARCHIVE_UNCOMPRESSED_BYTES}-byte uncompressed limit` };
    }
    return { ok: false, reason: "archive is not valid gzip data" };
  }
  if (tar.length === 0 || tar.length % BLOCK_SIZE !== 0) {
    return { ok: false, reason: "tar stream is truncated or misaligned" };
  }
  const files: TarOutputFile[] = [];
  const seen = new Set<string>();
  let offset = 0;
  while (offset < tar.length) {
    const block = tar.subarray(offset, offset + BLOCK_SIZE);
    if (isZeroBlock(block)) {
      for (let index = offset; index < tar.length; index += 1) {
        if (tar[index] !== 0) return { ok: false, reason: "archive has non-zero data after the end-of-archive marker" };
      }
      break;
    }
    if (files.length >= MAX_ARCHIVE_ENTRIES) {
      return { ok: false, reason: `archive exceeds the ${MAX_ARCHIVE_ENTRIES}-entry limit` };
    }
    const expected = parseOctal(block, 148, 8);
    if (expected === null || expected !== headerChecksum(block)) {
      return { ok: false, reason: "tar header checksum mismatch" };
    }
    if (block.subarray(257, 262).toString("ascii") !== "ustar") {
      return { ok: false, reason: "unsupported tar header magic" };
    }
    const typeflag = block[156] === 0 ? "0" : String.fromCharCode(block[156]!);
    if (typeflag !== "0") {
      const reason =
        typeflag === "1"
          ? "hardlink entry refused"
          : typeflag === "2"
            ? "symlink entry refused"
            : typeflag === "5"
              ? "directory entry refused"
              : `non-regular tar entry refused (type ${typeflag})`;
      return { ok: false, reason, path: cString(block, 0, 100) };
    }
    const name = cString(block, 0, 100);
    const prefix = cString(block, 345, 155);
    const full = prefix.length > 0 ? `${prefix}/${name}` : name;
    const normalized = tryNormalizeBundlePath(full);
    if (normalized === null) {
      return { ok: false, reason: "tar entry escapes the archive root", path: full };
    }
    const size = parseOctal(block, 124, 12);
    if (size === null) {
      return { ok: false, reason: "tar entry size is not valid octal", path: normalized };
    }
    const dataStart = offset + BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) {
      return { ok: false, reason: "tar entry data is truncated", path: normalized };
    }
    if (seen.has(normalized)) {
      return { ok: false, reason: "duplicate tar entry", path: normalized };
    }
    seen.add(normalized);
    files.push({ path: normalized, data: tar.subarray(dataStart, dataEnd) });
    offset = dataStart + Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    if (offset > tar.length) {
      return { ok: false, reason: "tar entry padding is truncated", path: normalized };
    }
  }
  return { ok: true, files };
}
