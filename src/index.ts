import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { parseChatText } from "./parse.js";
import type { Chat, ExportFile, ReadOptions } from "./types.js";
import { openZip, readEntry, type OpenedZip, type ZipEntry } from "./zip.js";

export type { Attachment, AttachmentKind, Chat, DateOrder, ExportFile, Message, ReadOptions } from "./types.js";
export { attachmentKind, parseChatText } from "./parse.js";
export { toCsv, toJson, toMarkdown } from "./format.js";

const DEFAULT_MAX_ENTRY = 512 * 1024 * 1024;
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function chatTitle(name: string): string | null {
  const base = basename(name).replace(/\.txt$/i, "");
  return base === "_chat" ? null : base;
}

/** The chat text: `_chat.txt` on iOS, `WhatsApp Chat with ….txt` (in the phone's language) on Android. */
function findChatEntry(entries: ZipEntry[]): ZipEntry | undefined {
  const txt = entries.filter((e) => /\.txt$/i.test(e.name) && !e.name.startsWith("__MACOSX/"));
  return (
    txt.find((e) => basename(e.name) === "_chat.txt") ??
    txt.filter((e) => !e.name.includes("/")).sort((a, b) => b.size - a.size)[0] ??
    txt.sort((a, b) => b.size - a.size)[0]
  );
}

async function looksLikeZip(input: string | Buffer): Promise<boolean> {
  if (typeof input !== "string") return input.subarray(0, 4).equals(ZIP_MAGIC);
  const file = await open(input, "r");
  try {
    const head = Buffer.alloc(4);
    await file.read(head, 0, 4, 0);
    return head.equals(ZIP_MAGIC);
  } finally {
    await file.close();
  }
}

/**
 * Reads a WhatsApp chat export: the `.zip` from "Export chat" (with or without media) or the bare `.txt`.
 * Accepts a file path or the file's bytes.
 */
export async function readExport(input: string | Buffer, options: ReadOptions = {}): Promise<Chat> {
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY;

  if (!(await looksLikeZip(input))) {
    const text = typeof input === "string" ? await readFile(input, "utf8") : input.toString("utf8");
    const title = typeof input === "string" ? chatTitle(input) : null;
    return parseChatText(text, [], { dateOrder: options.dateOrder, title });
  }

  let opened: OpenedZip = await openZip(input);
  const warnings: string[] = [];
  try {
    let chatEntry = findChatEntry(opened.entries);

    // Windows hides the .zip extension, so people zip the export a second time.
    if (!chatEntry && opened.entries.length === 1) {
      const inner = await readEntry(opened, opened.entries[0], maxEntryBytes);
      if (inner.subarray(0, 4).equals(ZIP_MAGIC)) {
        opened.close();
        opened = await openZip(inner);
        chatEntry = findChatEntry(opened.entries);
        warnings.push("The export was zipped a second time; read the archive inside it.");
      }
    }

    if (!chatEntry) throw new Error("No chat text (.txt) found in the archive. Is this a WhatsApp export?");

    if (opened.entries.some((e) => e.method === 9)) warnings.push("The archive uses Deflate64 (re-zipped by Windows Explorer); decoded it.");
    if (opened.entries.some((e) => e.legacyName)) warnings.push("Some file names were not marked as UTF-8; decoded them.");

    const text = (await readEntry(opened, chatEntry, maxEntryBytes)).toString("utf8");
    const files: ExportFile[] = opened.entries
      .filter((e) => e !== chatEntry && !e.name.startsWith("__MACOSX/"))
      .map((e) => ({ name: e.name, size: e.size }));

    const chat = parseChatText(text, files, { dateOrder: options.dateOrder, title: chatTitle(chatEntry.name) });
    chat.warnings.unshift(...warnings);
    return chat;
  } finally {
    opened.close();
  }
}

async function openExportZip(input: string | Buffer, maxEntryBytes: number): Promise<OpenedZip> {
  const opened = await openZip(input);
  if (!findChatEntry(opened.entries) && opened.entries.length === 1) {
    const inner = await readEntry(opened, opened.entries[0], maxEntryBytes);
    opened.close();
    return openZip(inner);
  }
  return opened;
}

/** Reads one file out of an export, by the name the chat uses for it. Returns null when the export does not carry it. */
export async function readMedia(input: string | Buffer, name: string, options: ReadOptions = {}): Promise<Buffer | null> {
  const max = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY;
  const opened = await openExportZip(input, max);
  try {
    const entry = opened.entries.find((e) => e.name === name) ?? opened.entries.find((e) => basename(e.name) === name);
    return entry ? await readEntry(opened, entry, max) : null;
  } finally {
    opened.close();
  }
}

/** Writes every file of the export except the chat text into `dir`, flat, under its own name. Returns how many were written. */
export async function extractMedia(input: string | Buffer, dir: string, options: ReadOptions = {}): Promise<number> {
  const max = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY;
  const opened = await openExportZip(input, max);
  try {
    const chatEntry = findChatEntry(opened.entries);
    await mkdir(dir, { recursive: true });
    let written = 0;
    for (const e of opened.entries) {
      if (e === chatEntry || e.name.startsWith("__MACOSX/")) continue;
      const name = basename(e.name);
      if (!name || name.startsWith(".")) continue;
      await writeFile(join(dir, name), await readEntry(opened, e, max));
      written++;
    }
    return written;
  } finally {
    opened.close();
  }
}
