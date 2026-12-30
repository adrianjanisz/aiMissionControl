// What a file is, in a word, from its name.

/** As many files as pictures go along with one message. */
export const MOST_FILES = 20;

// word, icon, and the endings it is for
const KINDS = [
  ['PDF', 'paper', 'pdf'],
  ['Word', 'paper', 'doc docx docm dot dotx rtf'],
  ['Presentation', 'paper', 'ppt pptx pptm odp key'],
  ['Spreadsheet', 'sheet', 'xls xlsx xlsm ods csv tsv'],
  ['Text', 'paper', 'txt md markdown log tex odt epub'],
  ['Web page', 'code', 'html htm mhtml'],
  ['Archive', 'zip', 'zip rar 7z tar gz tgz bz2 xz'],
  ['Picture', 'picture', 'png jpg jpeg gif webp svg bmp tif tiff heic heif avif ico psd'],
  ['Sound', 'note', 'mp3 wav ogg oga opus flac m4a aac wma mid midi'],
  ['Video', 'film', 'mp4 m4v mov mkv webm avi mpg mpeg wmv'],
  ['Program', 'file', 'exe msi dll'],
  ['Code', 'code', 'js mjs cjs ts jsx tsx json jsonc css scss less py ipynb rb php java kt c h cc cpp hpp cs go rs swift lua luau sql sh ps1 bat cmd xml yaml yml toml ini'],
];
const byEnding = new Map(KINDS.flatMap(([word, icon, endings]) => endings.split(' ').map((ending) => [ending, { word, icon }])));

/** { word, icon } for a file or a folder. */
export function kindOf({ name, folder }) {
  if (folder) return { word: 'Folder', icon: 'folder' };
  const ending = /[^.]\.([^.\s]{1,10})$/.exec(name)?.[1] ?? '';
  return byEnding.get(ending.toLowerCase()) ?? { word: ending ? `${ending.toUpperCase()} file` : 'File', icon: 'file' };
}

/** "812 bytes", "14 KB", "1.2 MB" */
export function sizeWord(bytes) {
  if (bytes < 1000) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = bytes / 1000;
  let n = 0;
  while (size >= 999.5 && n < units.length - 1) {
    size /= 1000;
    n++;
  }
  return `${size < 9.95 && n > 0 ? size.toFixed(1).replace('.0', '') : Math.round(size)} ${units[n]}`;
}

/** "PDF, 1.2 MB" */
export const aboutFile = (file) => [kindOf(file).word, file.size !== undefined && sizeWord(file.size)].filter(Boolean).join(', ');
