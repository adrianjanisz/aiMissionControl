// Reads the name of a file the way Claude writes it: "src/app.js", "docs\notes.md:12", "C:\work\report.pdf".
// This only looks at the words. Whether there is such a file is for the main process to say.

export const MOST_NAMES = 200; // in one question
const LONGEST = 1_000;

const LINE = /(?::(\d{1,7})(?::(\d{1,5}))?(?:-\d+(?::\d+)?)?|#L(\d{1,7})(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;
// What Windows does not have in a name, and what can make a name look like another one.
const NOT_IN_NAMES = /[\x00-\x1f\x7f<>"|?*:\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
// These stand for a printer, a port or nothing at all, in any folder and with any ending.
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[\d¹²³]|lpt[\d¹²³])\s*(\.|$)/i;

/** Whether a part of a path can be a file or folder of its own. */
export const isName = (part) => !NOT_IN_NAMES.test(part) && !DEVICE.test(part) && !/[. ]$/.test(part);

/**
 * { path, line, column }, or null when it cannot be the name of a file here. The path starts with a drive, or belongs to the
 * chat's folder. Addresses in a network, devices and hidden parts of files ("a.txt:b") are never names here.
 */
export function readName(text) {
  if (typeof text !== 'string' || text.length > LONGEST) return null;
  const written = text.trim();
  const [end = '', line, column, hash] = LINE.exec(written) ?? [];
  const path = (end ? written.slice(0, -end.length) : written).replaceAll('/', '\\');
  const [drive = ''] = /^[a-z]:\\/i.exec(path) ?? [];
  const parts = path.slice(drive.length).replace(/\\$/, '').split('\\');
  if (parts.every((part) => part === '' || part === '.')) return drive && parts.length === 1 ? { path: drive, line: 0, column: 0 } : null;
  if (!parts.every((part) => part === '.' || part === '..' || (part !== '' && isName(part)))) return null;
  return { path, line: Number(line ?? hash ?? 0), column: Number(column ?? 0) };
}

/** The name in a link that does not lead to the web: "src/my%20file.js", "file:///C:/work/report.pdf". */
export function nameInLink(href) {
  const name = href.replace(/^file:\/\/\/(?=[a-z]:)/i, '');
  try {
    return decodeURIComponent(name);
  } catch {
    return name; // the % belongs to it
  }
}
