#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { extractMedia, readExport, toCsv, toJson, toMarkdown, type DateOrder } from "./index.js";

const HELP = `Usage: whatsapp-export-reader <export.zip | chat.txt> [options]

Reads a WhatsApp chat export and prints it as Markdown, JSON or CSV.

Options:
  -f, --format <md|json|csv>   Output format (default: md)
  -o, --out <file>             Write to a file instead of stdout
      --date-order <dmy|mdy|ymd>  Set the date order instead of inferring it
      --media <dir>            Also extract the photos, voice notes and other files
  -h, --help                   Show this help

Voice messages are listed, not transcribed. For a PDF with every voice
message transcribed in place: https://zap2doc.com/
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      format: { type: "string", short: "f", default: "md" },
      out: { type: "string", short: "o" },
      "date-order": { type: "string" },
      media: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help || positionals.length !== 1) {
    process.stdout.write(HELP);
    process.exit(values.help ? 0 : 1);
  }

  const order = values["date-order"];
  if (order && !["dmy", "mdy", "ymd"].includes(order)) throw new Error(`--date-order must be dmy, mdy or ymd`);
  const input = positionals[0];
  const chat = await readExport(input, { dateOrder: (order as DateOrder | undefined) ?? "auto" });

  const render = { md: toMarkdown, json: toJson, csv: toCsv }[values.format as "md" | "json" | "csv"];
  if (!render) throw new Error(`--format must be md, json or csv`);
  const output = render(chat);

  if (values.out) await writeFile(values.out, output);
  else process.stdout.write(output);

  if (values.media) {
    const written = await extractMedia(input, values.media);
    process.stderr.write(`Extracted ${written} file(s) to ${values.media}\n`);
  }

  for (const w of chat.warnings) process.stderr.write(`note: ${w}\n`);
}

main().catch((err: Error) => {
  process.stderr.write(`whatsapp-export-reader: ${err.message}\n`);
  process.exit(1);
});
