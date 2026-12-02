export type DateOrder = "dmy" | "mdy" | "ymd";

export type AttachmentKind =
  | "voice"
  | "audio"
  | "image"
  | "video"
  | "sticker"
  | "document"
  | "contact"
  | "other";

export interface Attachment {
  /** File name as the chat refers to it. */
  name: string;
  kind: AttachmentKind;
  /** Whether the export actually contains the file. "Without media" exports reference files they do not carry. */
  inExport: boolean;
  /** Uncompressed size in bytes, when the file is in the export. */
  size?: number;
}

export interface Message {
  /** Position in the chat, starting at 0. */
  index: number;
  /** Local wall-clock time as written in the export, `YYYY-MM-DDTHH:MM:SS`, no time zone (WhatsApp does not record one). */
  timestamp: string;
  /** Who sent it; `null` for notices WhatsApp writes itself ("Ana added Bruno"). */
  sender: string | null;
  /** Message text, multi-line messages joined with `\n`. For an attachment, the caption (or empty). */
  text: string;
  /** True for notices written by WhatsApp rather than by a person. */
  system: boolean;
  attachment?: Attachment;
  /** Set when the export replaced the media with a placeholder such as `<Media omitted>`. */
  omittedMedia?: AttachmentKind | "media";
}

export interface Chat {
  /** Chat name, from the `.txt` file name when the export carries one ("WhatsApp Chat with Ana"). */
  title: string | null;
  /** Which phone wrote the export, judged by the line format. */
  platform: "ios" | "android";
  dateOrder: DateOrder;
  messages: Message[];
  /** People who sent at least one message, in order of first appearance. */
  participants: string[];
  /** Every file in the export except the chat text. */
  files: ExportFile[];
  /** Things the reader noticed and worked around, in plain English. */
  warnings: string[];
}

export interface ExportFile {
  name: string;
  size: number;
}

export interface ReadOptions {
  /** Force the date order instead of inferring it. Default `"auto"`. */
  dateOrder?: DateOrder | "auto";
  /** Largest single entry the reader will inflate, in bytes. Default 512 MiB. */
  maxEntryBytes?: number;
}
