# whatsapp-export-reader

[![test](https://github.com/samrodrigues/whatsapp-export-reader/actions/workflows/test.yml/badge.svg)](https://github.com/samrodrigues/whatsapp-export-reader/actions/workflows/test.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Read a WhatsApp chat export — the `.zip` or `.txt` you get from **Export chat** on iPhone or Android — into structured messages, Markdown, JSON or CSV. Runs locally, as a command-line tool or a Node.js library.

```bash
npx whatsapp-export-reader "WhatsApp Chat with Ana.zip" > chat.md
```

- **iOS and Android formats**, 12- and 24-hour clocks, day-first and month-first dates, decided from the dates themselves.
- **Attachments linked to their messages**: photos, voice messages, videos, documents, stickers and contact cards, with a flag for files the chat mentions but the export does not contain ("Without media" exports).
- **Archives that other tools refuse**: exports re-zipped by Windows Explorer (Deflate64, file names without the UTF-8 flag) and exports zipped a second time.
- **Safe with untrusted files**: every entry is capped by its declared size and by the bytes actually inflated.
- **Nothing leaves your machine.** No network calls, no telemetry.

> Voice messages are listed, not transcribed, and the output is text, not a PDF. If you need a PDF of the conversation with every voice message transcribed where it was sent, [Zap2Doc](https://zap2doc.com/) does that from the same export.

## Contents

- [Command line](#command-line)
- [Library](#library)
- [What you get back](#what-you-get-back)
- [Supported formats](#supported-formats)
- [Exports re-zipped on Windows](#exports-re-zipped-on-windows)
- [How to export a chat from WhatsApp](#how-to-export-a-chat-from-whatsapp)
- [FAQ](#faq)

## Command line

Requires Node.js 18.17 or newer.

```bash
# Markdown to stdout (the default)
npx whatsapp-export-reader export.zip

# JSON or CSV, to a file
npx whatsapp-export-reader export.zip --format json --out chat.json
npx whatsapp-export-reader export.zip --format csv --out chat.csv

# Also extract the photos, voice notes and other files
npx whatsapp-export-reader export.zip --out chat.md --media ./media

# A bare .txt export works too
npx whatsapp-export-reader "WhatsApp Chat with Ana.txt"

# Set the date order when the chat cannot tell (see below)
npx whatsapp-export-reader export.zip --date-order mdy
```

Notes about the file (a guessed date order, missing attachments, a repaired archive) go to stderr, so they never end up in your output.

Markdown output has one heading per day and one line per message, which makes it easy to read and easy for an AI assistant to cite by date:

```markdown
# WhatsApp Chat with Ana Souza

Participants: Ana Souza, Bruno Lima

## 2024-01-05

*09:41 Messages and calls are end-to-end encrypted.*

**09:41 Ana Souza:** Did you get the contract?

**09:43 Bruno Lima:** [image: IMG-20240105-WA0003.jpg] page 2 is the signature

**12:10 Ana Souza:** [voice message: PTT-20240105-WA0004.opus]
```

## Library

```bash
npm install whatsapp-export-reader
```

```ts
import { writeFile } from "node:fs/promises";
import { readExport, toMarkdown, readMedia } from "whatsapp-export-reader";

const chat = await readExport("WhatsApp Chat with Ana.zip"); // a path or a Buffer

console.log(chat.participants);          // ["Ana Souza", "Bruno Lima"]
console.log(chat.messages.length);

const voiceNotes = chat.messages.filter((m) => m.attachment?.kind === "voice");
const missing = chat.messages.filter((m) => m.attachment && !m.attachment.inExport);

// The bytes of one attachment, by the name the chat uses
const photo = await readMedia("WhatsApp Chat with Ana.zip", "IMG-20240105-WA0003.jpg");

await writeFile("chat.md", toMarkdown(chat));
```

| Function | What it does |
| --- | --- |
| `readExport(input, options?)` | Reads a `.zip` or `.txt` export (path or `Buffer`) and returns a `Chat`. |
| `parseChatText(text, files?, options?)` | Parses chat text you already have in memory. |
| `readMedia(input, name, options?)` | Returns one attachment's bytes, or `null` if the export does not carry it. |
| `extractMedia(input, dir, options?)` | Writes every file of the export except the chat text into `dir`. |
| `toMarkdown(chat)` · `toJson(chat)` · `toCsv(chat)` | Renders a `Chat`. |

Options: `dateOrder` (`"auto"` by default, or `"dmy"`, `"mdy"`, `"ymd"`) and `maxEntryBytes` (512 MiB by default).

## What you get back

```ts
interface Chat {
  title: string | null;          // "WhatsApp Chat with Ana Souza", from the .txt name (iOS exports have none)
  platform: "ios" | "android";
  dateOrder: "dmy" | "mdy" | "ymd";
  participants: string[];        // people who sent at least one message
  messages: Message[];
  files: { name: string; size: number }[]; // everything in the export except the chat text
  warnings: string[];            // what the reader noticed and worked around
}

interface Message {
  index: number;
  timestamp: string;             // "2024-01-05T09:41:00", local time as written; WhatsApp records no time zone
  sender: string | null;         // null for notices WhatsApp writes itself
  text: string;                  // multi-line messages joined with "\n"; for an attachment, its caption
  system: boolean;               // "Ana added Bruno", "Messages and calls are end-to-end encrypted"
  attachment?: {
    name: string;
    kind: "voice" | "audio" | "image" | "video" | "sticker" | "document" | "contact" | "other";
    inExport: boolean;           // false when the chat mentions a file the export does not contain
    size?: number;
  };
  omittedMedia?: string;         // the export wrote "<Media omitted>" (or a translation) instead of the file
}
```

## Supported formats

| | iPhone (iOS) | Android |
| --- | --- | --- |
| Line format | `[05/03/2024, 14:02:11] Ana: text` | `05/03/2024, 14:02 - Ana: text` |
| Chat file | `_chat.txt` | `WhatsApp Chat with ….txt` (in the phone's language) |
| Attachment line | `<attached: 00000012-PHOTO-….jpg>` | `IMG-20240105-WA0003.jpg (file attached)` |

- **Dates**: `/`, `.` or `-` separators, two- or four-digit years, and year-first dates.
- **Times**: 24-hour, or 12-hour with `AM`/`PM`, `a.m.`/`p.m.`, including the narrow no-break space newer iPhones write before `PM`.
- **Attachment markers in any language**: the reader recognises the shape of the line and the file extension, so `<anexado: …>`, `<Anhang: …>` or `IMG-….jpg (arquivo anexado)` work without a translation table.
- **Media placeholders** (`<Media omitted>`, `image omitted`, `Bild weggelassen`, `imagem ocultada`…) are recognised in English, German and Portuguese.
- **Group chats** and **notices** (people added or removed, encryption notices) are read; notices come back with `system: true`.

### Day first or month first?

WhatsApp writes dates in the phone's regional format and does not say which one it used. The reader looks at every date in the chat: if any first field is above 12, the chat is day-first; if any second field is above 12, it is month-first. One unambiguous date decides for the whole export, and a 12-hour clock never overrides it (India, the UK and Australia write day-first dates with AM/PM).

When no date is above 12, typically a short chat early in a month, the order is a guess. The reader tells you so in `warnings`, and you can set it with `dateOrder` or `--date-order`.

### Not supported yet

Exports written with non-Latin digits, with the AM/PM marker before the time (Korean, Chinese, Japanese), or with a word between the date and the time (Finnish, Swedish) are not read by this package. Neither are encrypted backups (`.crypt14`): this reads exports, not backups. If an export fails with "No WhatsApp message lines found", open an issue with an anonymised sample line.

## Exports re-zipped on Windows

People often extract a WhatsApp export to look inside, then zip it again with Windows Explorer. That archive breaks most zip libraries in three ways, and this package handles all three:

1. **Deflate64 (compression method 9).** Explorer uses it for large archives. Python's `zipfile` raises `NotImplementedError: compression type 9 (deflate64)`, and many Node libraries fail with `Unknown compression method: 9`. This package decodes it with a WebAssembly inflater, loaded only when needed.
2. **File names without the UTF-8 flag.** A photo or voice note with an accented name no longer matches the name in the chat, so the message silently loses its attachment. Names are decoded as UTF-8 first, then CP437, as the zip specification says.
3. **A zip inside a zip.** Windows hides the `.zip` extension, so the export gets compressed a second time. The reader opens the inner archive.

The full story, with code for Python: [The WhatsApp export your zip library can't open](https://dev.to/samrodrigues/the-whatsapp-export-your-zip-library-cant-open-deflate64-legacy-file-names-and-a-zip-inside-a-zip-3ipm).

## How to export a chat from WhatsApp

**iPhone:** open the chat, tap the contact or group name at the top, scroll down and tap **Export Chat**, then choose **With all media** (or **Without media** for text only). Save the `.zip` to Files. Step by step: [how to export a WhatsApp chat on iPhone](https://zap2doc.com/blog/how-to-export-whatsapp-iphone/).

**Android:** open the chat, tap **⋮** → **More** → **Export chat**, then choose **Include media** or **Without media**. Step by step: [how to export a WhatsApp chat on Android](https://zap2doc.com/blog/how-to-export-whatsapp-android/).

Choose the option with media if you want the photos and voice messages; without it, each attachment line becomes a placeholder such as `<Media omitted>` or `image omitted`, and the files are not in the export.

## FAQ

**Does it transcribe voice messages?**
No. Voice messages come back as attachments with `kind: "voice"`, and `readMedia` or `--media` gives you the `.opus` files. To get them transcribed inside the conversation, use a speech-to-text model on those files, or upload the export to [Zap2Doc](https://zap2doc.com/), which returns a PDF with every voice message written out under it.

**Can it make a PDF?**
Not by itself. You can turn the Markdown output into a PDF with any Markdown tool, without photos or transcripts. For a formatted PDF with photos inline and voice messages transcribed, see [Zap2Doc](https://zap2doc.com/blog/whatsapp-chat-to-pdf/).

**Does my chat get uploaded anywhere?**
No. The package makes no network requests.

**Can I feed the result to ChatGPT, Claude or Gemini?**
Yes: the Markdown output is built for that, with one heading per day so the assistant can point to dates.

**What about very large exports?**
The archive is read entry by entry, not loaded whole. The chat text is read into memory, which is fine even for years of messages. Each entry is capped at 512 MiB by default (`maxEntryBytes`).

**Why does a message have `inExport: false`?**
The chat mentions a file the export does not contain. That happens with "Without media" exports, and when an export with media leaves some files out.

## Development

```bash
npm install
npm test        # vitest, with synthetic fixtures only
npm run build
```

Test fixtures are synthetic. Never commit a real chat.

## Related

- [`whatsapp-export-mcp`](https://github.com/samrodrigues/whatsapp-export-mcp): an MCP server built on this package, so Claude Desktop, Cursor and other clients can search and read an export through tools.
- [`whatsapp-export-skills`](https://github.com/samrodrigues/whatsapp-export-skills): a Claude skill that uses this package to answer questions about a chat with citations, build timelines and sort the media.

## License

MIT © Sam Rodrigues
