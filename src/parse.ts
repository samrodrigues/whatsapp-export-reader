import type { AttachmentKind, Chat, DateOrder, ExportFile, Message } from "./types.js";

// Invisible marks WhatsApp puts at line starts (U+200E/U+200F, BOM) and the
// no-break spaces newer iOS versions write before AM/PM.
const LEADING_MARKS = /^[‎‏﻿]+/;
const ODD_SPACES = /[   ]/g;

const DATE = String.raw`(\d{1,4})[./-] ?(\d{1,2})[./-] ?(\d{2,4})\.?`;
const TIME = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?: ?([AaPp])\.? ?[Mm]\.?)?`;
// iOS:     [31/12/2023, 21:41:05] Ana: text
// Android: 31/12/2023, 21:41 - Ana: text
const IOS_LINE = new RegExp(String.raw`^\[${DATE},? ${TIME}\] (.*)$`);
const ANDROID_LINE = new RegExp(String.raw`^${DATE},? ${TIME} - (.*)$`);

interface RawStamp {
  a: number; b: number; c: number; aDigits: number; cDigits: number;
  hour: number; minute: number; second: number; meridiem: "a" | "p" | null;
}

interface RawMessage {
  stamp: RawStamp;
  body: string;
}

function matchHeader(line: string): { stamp: RawStamp; body: string; platform: "ios" | "android" } | null {
  const ios = IOS_LINE.exec(line);
  const m = ios ?? ANDROID_LINE.exec(line);
  if (!m) return null;
  return {
    platform: ios ? "ios" : "android",
    body: m[8],
    stamp: {
      a: Number(m[1]), b: Number(m[2]), c: Number(m[3]),
      aDigits: m[1].length, cDigits: m[3].length,
      hour: Number(m[4]), minute: Number(m[5]), second: m[6] ? Number(m[6]) : 0,
      meridiem: m[7] ? (m[7].toLowerCase() as "a" | "p") : null,
    },
  };
}

/** Decides the date order for the whole export. A field above 12 is proof; without one the order is a guess, reported as a warning. */
export function resolveDateOrder(stamps: RawStamp[], warnings: string[]): DateOrder {
  if (stamps.some((s) => s.aDigits === 4)) return "ymd";
  if (stamps.some((s) => s.a > 12)) return "dmy";
  if (stamps.some((s) => s.b > 12)) return "mdy";
  const twelveHour = stamps.some((s) => s.meridiem !== null);
  const guess: DateOrder = twelveHour ? "mdy" : "dmy";
  if (stamps.length > 0) {
    warnings.push(
      `No date in the chat has a day above 12, so the date order is a guess (${guess === "dmy" ? "day first" : "month first"}). Pass dateOrder to set it.`,
    );
  }
  return guess;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toTimestamp(s: RawStamp, order: DateOrder): string | null {
  let year: number, month: number, day: number;
  if (order === "ymd") [year, month, day] = [s.a, s.b, s.c];
  else if (order === "dmy") [day, month, year] = [s.a, s.b, s.c];
  else [month, day, year] = [s.a, s.b, s.c];
  if (order !== "ymd" && s.cDigits === 2) year += 2000;
  let hour = s.hour;
  if (s.meridiem === "a" && hour === 12) hour = 0;
  if (s.meridiem === "p" && hour < 12) hour += 12;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || s.minute > 59 || s.second > 59) return null;
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(s.minute)}:${pad(s.second)}`;
}

const AUDIO_EXT = new Set(["m4a", "mp3", "aac", "amr", "wav", "ogg", "oga"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "heic", "webp"]);
const VIDEO_EXT = new Set(["mp4", "mov", "3gp", "avi", "mkv", "webm"]);
const DOCUMENT_EXT = new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "rtf", "odt"]);

export function attachmentKind(name: string): AttachmentKind {
  const base = name.split("/").pop() ?? name;
  const ext = base.includes(".") ? base.split(".").pop()!.toLowerCase() : "";
  if (ext === "opus" || /^PTT-/i.test(base)) return "voice";
  if (/^STK-|STICKER-/i.test(base) || ext === "was") return "sticker";
  if (ext === "vcf") return "contact";
  if (AUDIO_EXT.has(ext)) return "audio";
  if (IMAGE_EXT.has(ext)) return "image";
  if (VIDEO_EXT.has(ext)) return "video";
  if (DOCUMENT_EXT.has(ext)) return "document";
  return "other";
}

// iOS: "<attached: 00000012-PHOTO-2024-01-05-10-00-00.jpg>", with the keyword in the
// phone's language ("<anexado: …>", "<Anhang: …>"); zh writes a fullwidth colon.
// Accepting any keyword when the wrapped name has an extension avoids listing
// languages. The keyword run excludes ":" so the match can only end at one colon.
const IOS_ATTACHMENT = /^<[^<>:：]{1,40}[:：] ?([^\s<>][^<>]*\.[A-Za-z0-9]{2,5})>$/;
// Android: "IMG-20240105-WA0003.jpg (file attached)", parenthesis in the phone's language.
const ANDROID_ATTACHMENT = /^([^\s()][^()]*\.[A-Za-z0-9]{2,5}) \([^()]{1,40}\)$/;

// Placeholders the export writes instead of the media. Only spellings seen in real exports.
const OMITTED: Record<string, AttachmentKind | "media"> = {
  "<media omitted>": "media",
  "image omitted": "image",
  "gif omitted": "image",
  "video omitted": "video",
  "audio omitted": "audio",
  "sticker omitted": "sticker",
  "document omitted": "document",
  "contact card omitted": "contact",
  "<medien ausgeschlossen>": "media",
  "bild weggelassen": "image",
  "video weggelassen": "video",
  "audio weggelassen": "audio",
  "sticker weggelassen": "sticker",
  "imagem ocultada": "image",
  "áudio ocultado": "audio",
  "vídeo omitido": "video",
  "figurinha omitida": "sticker",
};

function splitSender(body: string): { sender: string | null; text: string } {
  const at = body.indexOf(": ");
  if (at > 0 && at <= 100 && !body.slice(0, at).includes("\n")) {
    return { sender: body.slice(0, at), text: body.slice(at + 2) };
  }
  // "Ana:" with the message starting on the next line
  const bare = /^([^:\n]{1,100}):$/.exec(body.split("\n")[0]);
  if (bare) return { sender: bare[1], text: body.split("\n").slice(1).join("\n") };
  return { sender: null, text: body };
}

export function parseChatText(
  raw: string,
  files: ExportFile[] = [],
  options: { dateOrder?: DateOrder | "auto"; title?: string | null } = {},
): Chat {
  const warnings: string[] = [];
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const rawMessages: RawMessage[] = [];
  const platforms = { ios: 0, android: 0 };

  for (const original of lines) {
    const line = original.replace(LEADING_MARKS, "").replace(ODD_SPACES, " ");
    const header = matchHeader(line);
    if (header) {
      platforms[header.platform]++;
      rawMessages.push({ stamp: header.stamp, body: header.body });
    } else if (rawMessages.length > 0) {
      rawMessages[rawMessages.length - 1].body += "\n" + original;
    }
  }

  if (rawMessages.length === 0) {
    throw new Error(
      "No WhatsApp message lines found. This reader supports the iOS and Android export formats in Latin-script locales; see the README for the list.",
    );
  }

  const dateOrder =
    options.dateOrder && options.dateOrder !== "auto"
      ? options.dateOrder
      : resolveDateOrder(rawMessages.map((m) => m.stamp), warnings);

  const byName = new Map<string, ExportFile>();
  for (const f of files) {
    byName.set(f.name, f);
    byName.set(f.name.split("/").pop()!, f);
  }

  const messages: Message[] = [];
  const participants: string[] = [];
  let badStamps = 0;

  for (const rm of rawMessages) {
    const timestamp = toTimestamp(rm.stamp, dateOrder);
    if (!timestamp) {
      badStamps++;
      continue;
    }
    const { sender, text: untrimmed } = splitSender(rm.body);
    const fullText = untrimmed.replace(/\s+$/, "");
    const [firstRaw, ...rest] = fullText.split("\n");
    const first = firstRaw.replace(LEADING_MARKS, "").trim();
    const marked = LEADING_MARKS.test(firstRaw);
    const message: Message = { index: messages.length, timestamp, sender, text: fullText.replace(LEADING_MARKS, ""), system: sender === null };

    const attached = IOS_ATTACHMENT.exec(first) ?? ANDROID_ATTACHMENT.exec(first);
    const omitted = OMITTED[first.toLowerCase()];
    if (attached) {
      const name = attached[1].trim();
      const file = byName.get(name);
      message.attachment = { name, kind: attachmentKind(name), inExport: Boolean(file), ...(file ? { size: file.size } : {}) };
      message.text = rest.join("\n").trim();
    } else if (omitted) {
      message.omittedMedia = omitted;
      message.text = "";
    } else if (marked && sender !== null && rest.length === 0) {
      // iOS writes its own notices ("Messages and calls are end-to-end encrypted")
      // under the chat's name, marked with U+200E.
      message.system = true;
    }

    if (message.sender && !message.system && !participants.includes(message.sender)) participants.push(message.sender);
    messages.push(message);
  }

  if (badStamps > 0) warnings.push(`${badStamps} line(s) had a date or time that does not exist under ${dateOrder} order and were skipped.`);

  const missing = messages.filter((m) => m.attachment && !m.attachment.inExport).length;
  if (missing > 0 && files.length > 0) warnings.push(`${missing} attachment(s) are referenced by the chat but not in the export.`);

  return {
    title: options.title ?? null,
    platform: platforms.ios >= platforms.android ? "ios" : "android",
    dateOrder,
    messages,
    participants,
    files,
    warnings,
  };
}
