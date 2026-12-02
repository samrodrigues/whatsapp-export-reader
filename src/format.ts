import type { Chat, Message } from "./types.js";

function describe(m: Message): string {
  if (m.attachment) {
    const label = m.attachment.kind === "voice" ? "voice message" : m.attachment.kind;
    const missing = m.attachment.inExport ? "" : ", not in export";
    return `[${label}: ${m.attachment.name}${missing}]` + (m.text ? ` ${m.text}` : "");
  }
  if (m.omittedMedia) return `[${m.omittedMedia} omitted by the export]`;
  return m.text;
}

/** One `##` heading per day, one line per message. Easy to read, and easy for an LLM to cite by date. */
export function toMarkdown(chat: Chat): string {
  const out: string[] = [`# ${chat.title ?? "WhatsApp chat"}`, ""];
  if (chat.participants.length) out.push(`Participants: ${chat.participants.join(", ")}`, "");
  let day = "";
  for (const m of chat.messages) {
    const [date, time] = m.timestamp.split("T");
    if (date !== day) {
      day = date;
      out.push(`## ${date}`, "");
    }
    const hhmm = time.slice(0, 5);
    const body = describe(m).replace(/\n/g, "  \n");
    out.push(m.system || !m.sender ? `*${hhmm} ${body}*` : `**${hhmm} ${m.sender}:** ${body}`, "");
  }
  return out.join("\n");
}

export function toJson(chat: Chat): string {
  return JSON.stringify(chat, null, 2);
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(chat: Chat): string {
  const rows = [["timestamp", "sender", "text", "system", "attachment", "attachment_kind", "attachment_in_export"]];
  for (const m of chat.messages) {
    rows.push([
      m.timestamp,
      m.sender ?? "",
      m.text,
      String(m.system),
      m.attachment?.name ?? "",
      m.attachment?.kind ?? m.omittedMedia ?? "",
      m.attachment ? String(m.attachment.inExport) : "",
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
