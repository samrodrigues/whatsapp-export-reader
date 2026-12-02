import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Readable, Transform, type TransformCallback } from "node:stream";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { decodeCp437 } from "./cp437.js";

const STORED = 0;
const DEFLATED = 8;
const DEFLATE64 = 9;
const UTF8_FLAG = 0x800;

export interface ZipEntry {
  name: string;
  size: number;
  method: number;
  /** Name was not flagged UTF-8 and had to be decoded another way. */
  legacyName: boolean;
  entry: Entry;
}

export interface OpenedZip {
  zip: ZipFile;
  entries: ZipEntry[];
  close(): void;
}

/** Zip names without the UTF-8 flag: try UTF-8 first (many tools write it unflagged), then CP437 as the spec says. */
export function decodeName(raw: Buffer, flags: number): { name: string; legacy: boolean } {
  if (flags & UTF8_FLAG) return { name: raw.toString("utf8"), legacy: false };
  if (raw.every((b) => b < 0x80)) return { name: raw.toString("latin1"), legacy: false };
  try {
    return { name: new TextDecoder("utf-8", { fatal: true }).decode(raw), legacy: true };
  } catch {
    return { name: decodeCp437(raw), legacy: true };
  }
}

function fromZip(zip: ZipFile): Promise<OpenedZip> {
  return new Promise((resolve, reject) => {
    const entries: ZipEntry[] = [];
    zip.on("entry", (entry: Entry) => {
      const { name, legacy } = decodeName(entry.fileName as unknown as Buffer, entry.generalPurposeBitFlag);
      if (!name.endsWith("/")) {
        entries.push({ name, size: entry.uncompressedSize, method: entry.compressionMethod, legacyName: legacy, entry });
      }
      zip.readEntry();
    });
    zip.on("end", () => resolve({ zip, entries, close: () => zip.close() }));
    zip.on("error", reject);
    zip.readEntry();
  });
}

const OPTIONS = { lazyEntries: true, decodeStrings: false, validateEntrySizes: true, autoClose: false } as const;

export function openZip(input: string | Buffer): Promise<OpenedZip> {
  return new Promise((resolve, reject) => {
    const done = (err: Error | null, zip?: ZipFile) => (err || !zip ? reject(err) : fromZip(zip).then(resolve, reject));
    if (typeof input === "string") yauzl.open(input, OPTIONS, done);
    else yauzl.fromBuffer(input, OPTIONS, done);
  });
}

type Deflate64Module = {
  setWasmExports(exports: WebAssembly.Exports): void;
  DecompressionStreamZlib: new (format: "deflate64-raw") => TransformStream<Uint8Array, Uint8Array>;
};
let deflate64: Promise<Deflate64Module> | null = null;

function loadDeflate64(): Promise<Deflate64Module> {
  deflate64 ??= (async () => {
    const mod = (await import("zlib-streams/zlib-streams.js" as string)) as Deflate64Module;
    const wasmPath = createRequire(import.meta.url).resolve("zlib-streams/zlib-streams.wasm");
    const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
    mod.setWasmExports(instance.exports);
    return mod;
  })().catch((err) => {
    deflate64 = null;
    throw err;
  });
  return deflate64;
}

/** Counts inflated bytes and stops past the limit: the declared size is metadata, not a promise. */
function capped(limit: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb: TransformCallback) {
      seen += chunk.length;
      if (seen > limit) cb(new Error(`entry inflates past ${limit} bytes`));
      else cb(null, chunk);
    },
  });
}

function rawStream(zip: ZipFile, entry: Entry, decode: boolean): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, decode ? {} : { decodeFileData: false }, (err, stream) => (err || !stream ? reject(err) : resolve(stream)));
  });
}

export async function readEntry(opened: OpenedZip, e: ZipEntry, maxBytes: number): Promise<Buffer> {
  if (e.size > maxBytes) throw new Error(`${e.name} declares ${e.size} bytes, over the ${maxBytes}-byte limit`);
  const limit = Math.min(e.size, maxBytes);
  let stream: Readable;
  if (e.method === STORED || e.method === DEFLATED) {
    stream = await rawStream(opened.zip, e.entry, true);
  } else if (e.method === DEFLATE64) {
    const { DecompressionStreamZlib } = await loadDeflate64();
    const raw = await rawStream(opened.zip, e.entry, false);
    const web = (Readable.toWeb(raw) as ReadableStream<Uint8Array>).pipeThrough(new DecompressionStreamZlib("deflate64-raw"));
    stream = Readable.fromWeb(web as Parameters<typeof Readable.fromWeb>[0]);
  } else {
    throw new Error(`${e.name} uses compression method ${e.method}, which this reader does not support`);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream.pipe(capped(limit))) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

