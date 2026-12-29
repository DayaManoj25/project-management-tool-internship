// WHICH FILES MAY BE UPLOADED, and how we check them.
//
// An ALLOWLIST (only these types), never a blocklist ("anything but .exe"):
// it's impossible to list every dangerous type, but easy to list useful ones.
//
// The browser's "Content-Type" and the file name are both chosen by the
// uploader, so neither can be trusted. We look at the file's first bytes, its
// SIGNATURE ("magic number"): every PNG starts with 89 50 4E 47, every PDF
// with "%PDF-". The extension must be allowed AND the bytes must match it, so
// "evil.html" renamed to "cat.png" is refused. The type we store (and later
// send back as Content-Type) comes from this table, not from the browser.
//
// No SVG and no HTML: both can contain scripts.

const ZIP = [0x50, 0x4b, 0x03, 0x04]; // "PK..": .zip, and .docx/.xlsx/.pptx are zip files inside

interface FileType {
  extensions: string[];
  mime: string;
  matches: (head: Buffer) => boolean;
}

const startsWith =
  (bytes: number[] | string, offset = 0) =>
  (head: Buffer) => {
    const expected = typeof bytes === 'string' ? Buffer.from(bytes, 'latin1') : Buffer.from(bytes);
    return head.length >= offset + expected.length && head.subarray(offset, offset + expected.length).equals(expected);
  };

// Plain text: no NUL bytes, and valid UTF-8. (stream: true tolerates a
// multi-byte character cut in half at the end of the sample.)
const isText = (head: Buffer) => {
  if (head.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
};

export const FILE_TYPES: FileType[] = [
  { extensions: ['png'], mime: 'image/png', matches: startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { extensions: ['jpg', 'jpeg'], mime: 'image/jpeg', matches: startsWith([0xff, 0xd8, 0xff]) },
  { extensions: ['gif'], mime: 'image/gif', matches: (h) => startsWith('GIF87a')(h) || startsWith('GIF89a')(h) },
  { extensions: ['webp'], mime: 'image/webp', matches: (h) => startsWith('RIFF')(h) && startsWith('WEBP', 8)(h) },
  { extensions: ['pdf'], mime: 'application/pdf', matches: startsWith('%PDF-') },
  { extensions: ['zip'], mime: 'application/zip', matches: startsWith(ZIP) },
  { extensions: ['docx'], mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', matches: startsWith(ZIP) },
  { extensions: ['xlsx'], mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', matches: startsWith(ZIP) },
  { extensions: ['pptx'], mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', matches: startsWith(ZIP) },
  { extensions: ['txt', 'log'], mime: 'text/plain', matches: isText },
  { extensions: ['csv'], mime: 'text/csv', matches: isText },
  { extensions: ['md'], mime: 'text/markdown', matches: isText },
];

export const ALLOWED_EXTENSIONS = FILE_TYPES.flatMap((t) => t.extensions);

// How many bytes to read for the check (enough for every signature, and a
// reasonable sample for the text check)
export const SNIFF_BYTES = 8192;

const extensionOf = (filename: string) => (filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '');

// The detected type, or null = refuse the file
export function detectFileType(filename: string, head: Buffer): { mime: string; extension: string } | null {
  const extension = extensionOf(filename);
  const type = FILE_TYPES.find((t) => t.extensions.includes(extension));
  if (!type || !type.matches(head)) return null;
  return { mime: type.mime, extension };
}

// The name people see. It is only ever DISPLAYED (and sent back in the
// download header), never used as a path on disk: files are stored under a
// random id. Still, clean it: keep only the last part of any path the browser
// sent ("C:\fakepath\a.png", "../../a.png"), drop control characters, limit
// the length while keeping the extension.
// Control characters (newlines, NUL, escape...): matching them IS the point here
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

export function cleanFilename(original: string): string {
  const base = original.split(/[/\\]/).pop() ?? '';
  const cleaned = base.replace(CONTROL_CHARACTERS, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'file';
  if (cleaned.length <= 200) return cleaned;
  const extension = extensionOf(cleaned);
  return extension && extension.length < 10 ? `${cleaned.slice(0, 199 - extension.length)}.${extension}` : cleaned.slice(0, 200);
}

// Content-Disposition for a download: "attachment" = always save, never show
// in the tab (a file can't run as a page on our site). filename* carries the
// real name in UTF-8 (RFC 5987); filename= is a plain-ASCII fallback.
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
