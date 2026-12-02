import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractMedia, readExport, readMedia, toCsv, toMarkdown } from "../src/index.js";
import { LRM, makeZip } from "./helpers.js";

const fixture = (name: string) => join(import.meta.dirname, "fixtures", name);

const ANDROID_US = [
  "1/5/24, 9:41 AM - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.",
  "1/5/24, 9:41 AM - Ana Souza: Did you get the contract?",
  "1/5/24, 9:42 AM - Bruno Lima: Yes, sending the photo now",
  "1/5/24, 9:43 AM - Bruno Lima: IMG-20240105-WA0003.jpg (file attached)",
  "page 2 is the signature",
  "1/5/24, 12:10 PM - Ana Souza: PTT-20240105-WA0004.opus (file attached)",
  "1/13/24, 8:00 PM - Ana Souza: Two lines",
  "in one message",
].join("\n");

describe("Android export", () => {
  it("reads messages, senders, attachments and month-first dates", async () => {
    const zip = await makeZip({
      "WhatsApp Chat with Ana Souza.txt": ANDROID_US,
      "IMG-20240105-WA0003.jpg": Buffer.alloc(1200),
      "PTT-20240105-WA0004.opus": Buffer.alloc(800),
    });
    const chat = await readExport(zip);

    expect(chat.platform).toBe("android");
    expect(chat.dateOrder).toBe("mdy");
    expect(chat.title).toBe("WhatsApp Chat with Ana Souza");
    expect(chat.participants).toEqual(["Ana Souza", "Bruno Lima"]);
    expect(chat.warnings).toEqual([]);

    const [notice, first, , photo, voice, multi] = chat.messages;
    expect(notice).toMatchObject({ sender: null, system: true, timestamp: "2024-01-05T09:41:00" });
    expect(first).toMatchObject({ sender: "Ana Souza", text: "Did you get the contract?", system: false });
    expect(photo.attachment).toEqual({ name: "IMG-20240105-WA0003.jpg", kind: "image", inExport: true, size: 1200 });
    expect(photo.text).toBe("page 2 is the signature");
    expect(voice).toMatchObject({ timestamp: "2024-01-05T12:10:00", attachment: { kind: "voice", inExport: true } });
    expect(multi).toMatchObject({ timestamp: "2024-01-13T20:00:00", text: "Two lines\nin one message" });
  });

  it("does not carry the file's final line break into the last message", async () => {
    const chat = await readExport(Buffer.from("13/01/2024, 10:00 - Ana: last\r\n\r\n"));
    expect(chat.messages[0].text).toBe("last");
  });

  it("marks attachments a 'Without media' export references but does not carry", async () => {
    const chat = await readExport(await makeZip({ "WhatsApp Chat with Ana Souza.txt": ANDROID_US, "IMG-20240105-WA0003.jpg": "x" }));
    const voice = chat.messages.find((m) => m.attachment?.kind === "voice")!;
    expect(voice.attachment!.inExport).toBe(false);
    expect(chat.warnings).toContain("1 attachment(s) are referenced by the chat but not in the export.");
  });

  it("recognises the placeholder an export writes instead of media", async () => {
    const chat = await readExport(Buffer.from("13/02/2024, 10:00 - Ana: <Media omitted>\n13/02/2024, 10:01 - Ana: ok"));
    expect(chat.messages[0]).toMatchObject({ omittedMedia: "media", text: "" });
    expect(chat.dateOrder).toBe("dmy");
  });
});

describe("iOS export", () => {
  const IOS_PT = [
    `[05/03/2024, 14:02:11] Família: ${LRM}As mensagens e as ligações são protegidas com a criptografia de ponta a ponta.`,
    "[05/03/2024, 14:02:30] Carla: Bom dia!",
    `[05/03/2024, 14:03:00] Carla: ${LRM}<anexado: 00000012-AUDIO-2024-03-05-14-03-00.opus>`,
    `[18/03/2024, 09:15:42] Davi: ${LRM}<anexado: 00000013-PHOTO-2024-03-18-09-15-42.jpg>`,
  ].join("\n");

  it("reads the bracketed format, localized attachment markers and day-first dates", async () => {
    const chat = await readExport(
      await makeZip({
        "_chat.txt": IOS_PT,
        "00000012-AUDIO-2024-03-05-14-03-00.opus": "a",
        "00000013-PHOTO-2024-03-18-09-15-42.jpg": "b",
      }),
    );
    expect(chat.platform).toBe("ios");
    expect(chat.title).toBeNull();
    expect(chat.dateOrder).toBe("dmy");
    expect(chat.messages[0]).toMatchObject({ system: true, sender: "Família" });
    expect(chat.participants).toEqual(["Carla", "Davi"]);
    expect(chat.messages[2].attachment).toMatchObject({ kind: "voice", inExport: true });
    expect(chat.messages[3]).toMatchObject({ timestamp: "2024-03-18T09:15:42", attachment: { kind: "image" } });
  });

  it("reads 12-hour times written with a narrow no-break space", async () => {
    const chat = await readExport(Buffer.from("[1/13/24, 9:05:00 PM] Sam: hi\n[1/13/24, 12:30:00 AM] Sam: late"));
    expect(chat.messages.map((m) => m.timestamp)).toEqual(["2024-01-13T21:05:00", "2024-01-13T00:30:00"]);
  });
});

describe("date order", () => {
  const AMBIGUOUS = "03/04/2024, 10:00 - Ana: hi\n05/04/2024, 10:00 - Ana: again";

  it("reports a guess when no day is above 12, and lets the caller decide", async () => {
    const guessed = await readExport(Buffer.from(AMBIGUOUS));
    expect(guessed.messages[0].timestamp).toBe("2024-04-03T10:00:00");
    expect(guessed.warnings[0]).toMatch(/date order is a guess/);

    const forced = await readExport(Buffer.from(AMBIGUOUS), { dateOrder: "mdy" });
    expect(forced.messages[0].timestamp).toBe("2024-03-04T10:00:00");
    expect(forced.warnings).toEqual([]);
  });

  it("lets one unambiguous date decide for the whole export, even with AM/PM", async () => {
    const chat = await readExport(Buffer.from("02/03/24, 1:45 PM - Ana: hi\n18/03/24, 1:46 PM - Ana: later"));
    expect(chat.dateOrder).toBe("dmy");
    expect(chat.messages[0].timestamp).toBe("2024-03-02T13:45:00");
  });
});

describe("archives re-zipped on Windows", () => {
  it("decodes Deflate64 entries", async () => {
    const chat = await readExport(fixture("explorer-deflate64.zip"));
    expect(chat.messages).toHaveLength(5);
    expect(chat.messages.filter((m) => m.attachment?.inExport)).toHaveLength(3);
    expect(chat.warnings.join(" ")).toMatch(/Deflate64/);
    const photo = await readMedia(fixture("explorer-deflate64.zip"), "00000002-PHOTO-2026-11-10-14-03-00.jpg");
    expect(photo!.subarray(0, 4)).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  });

  it("matches attachments whose names are not flagged UTF-8", async () => {
    const chat = await readExport(fixture("explorer-cp437-names.zip"));
    const memo = chat.messages.find((m) => m.attachment?.name.includes("Jürgen"))!;
    expect(memo.attachment).toMatchObject({ name: "00000003-Sprachmemo Jürgen.m4a", kind: "audio", inExport: true });
    expect(chat.participants).toEqual(["Anna Becker", "Jörg Müller"]);
  });

  it("opens an export that was zipped a second time", async () => {
    const inner = await makeZip({ "_chat.txt": "[13/01/2024, 10:00:00] Ana: inside", "00000001-PHOTO-2024-01-13-10-00-00.jpg": "p" });
    const chat = await readExport(await makeZip({ "WhatsApp Chat - Ana": inner }));
    expect(chat.messages[0].text).toBe("inside");
    expect(chat.files.map((f) => f.name)).toEqual(["00000001-PHOTO-2024-01-13-10-00-00.jpg"]);
    expect(chat.warnings[0]).toMatch(/zipped a second time/);
  });
});

describe("limits and errors", () => {
  it("refuses an entry larger than the limit", async () => {
    const zip = await makeZip({ "_chat.txt": "[13/01/2024, 10:00:00] Ana: " + "x".repeat(5000) });
    await expect(readExport(zip, { maxEntryBytes: 1000 })).rejects.toThrow(/over the 1000-byte limit/);
  });

  it("says plainly when the file is not a WhatsApp chat", async () => {
    await expect(readExport(Buffer.from("just some notes\nnothing else"))).rejects.toThrow(/No WhatsApp message lines/);
    await expect(readExport(await makeZip({ "photo.jpg": "x", "other.png": "y" }))).rejects.toThrow(/No chat text/);
  });
});

describe("output", () => {
  it("writes Markdown with one heading per day", async () => {
    const chat = await readExport(await makeZip({ "WhatsApp Chat with Ana Souza.txt": ANDROID_US }));
    const md = toMarkdown(chat);
    expect(md).toContain("## 2024-01-05");
    expect(md).toContain("## 2024-01-13");
    expect(md).toContain("**09:41 Ana Souza:** Did you get the contract?");
    expect(md).toContain("**12:10 Ana Souza:** [voice message: PTT-20240105-WA0004.opus, not in export]");
  });

  it("writes CSV that survives commas, quotes and line breaks", async () => {
    const chat = await readExport(Buffer.from('13/01/2024, 10:00 - Ana: a, "b"\nc'));
    expect(toCsv(chat).split("\n")[1]).toBe('2024-01-13T10:00:00,Ana,"a, ""b""');
  });

  it("extracts the media files to a folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wer-"));
    const zipPath = join(dir, "export.zip");
    await writeFile(zipPath, await makeZip({ "_chat.txt": "[13/01/2024, 10:00:00] Ana: hi", "media/IMG-1.jpg": "img" }));
    expect(await extractMedia(zipPath, join(dir, "out"))).toBe(1);
    expect(await readdir(join(dir, "out"))).toEqual(["IMG-1.jpg"]);
    expect(await readFile(join(dir, "out", "IMG-1.jpg"), "utf8")).toBe("img");
  });
});
