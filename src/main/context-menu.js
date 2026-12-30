// What a right-click offers. No Electron in here, so it can be tested: `contents` is the page the menu is for.

const SUGGESTIONS = 5;
const LINE = { type: 'separator' };

/** The http(s) address in `value`. Anything else is refused. */
export function webAddress(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only web links can be opened.');
  return url.href;
}

function spelling({ misspelledWord: word, dictionarySuggestions: found }, contents) {
  if (!word) return [];
  const words = found.slice(0, SUGGESTIONS).map((label) => ({ label: plain(label), click: () => contents.replaceMisspelling(label) }));
  return [
    ...(words.length ? words : [{ label: 'No suggestions', enabled: false }]),
    LINE,
    { label: 'Add to dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(word) },
    LINE,
  ];
}

/** Windows underlines the letter after a single &. */
const plain = (label) => label.replaceAll('&', '&&');

/** The menu for what Chromium says is under the pointer. Empty where there is nothing to do. */
export function editMenu(params, contents) {
  const can = params.editFlags;
  if (params.isEditable) {
    return [
      ...spelling(params, contents),
      { label: 'Undo', accelerator: 'Ctrl+Z', enabled: can.canUndo, click: () => contents.undo() },
      LINE,
      { label: 'Cut', accelerator: 'Ctrl+X', enabled: can.canCut, click: () => contents.cut() },
      { label: 'Copy', accelerator: 'Ctrl+C', enabled: can.canCopy, click: () => contents.copy() },
      { label: 'Paste', accelerator: 'Ctrl+V', enabled: can.canPaste, click: () => contents.paste() },
      LINE,
      { label: 'Select all', accelerator: 'Ctrl+A', enabled: can.canSelectAll, click: () => contents.selectAll() },
    ];
  }
  if (params.selectionText.trim()) return [{ label: 'Copy', accelerator: 'Ctrl+C', click: () => contents.copy() }];
  return [];
}

/** The menu for a link in a reply. `selected`: some text on the page is selected too. */
export function linkMenu(link, { selected, contents, copy, open }) {
  const address = webAddress(link);
  return [
    { label: 'Open link', click: () => open(address) },
    { label: 'Copy link address', click: () => copy(address) },
    ...(selected ? [LINE, { label: 'Copy', accelerator: 'Ctrl+C', click: () => contents.copy() }] : []),
  ];
}

/** The menu for a file or folder that is named in the conversation. */
export function fileMenu({ selected, contents, open, show, copy }) {
  return [
    { label: 'Open', click: () => open() },
    { label: 'Show in folder', click: () => show() },
    { label: 'Copy path', click: () => copy() },
    ...(selected ? [LINE, { label: 'Copy', accelerator: 'Ctrl+C', click: () => contents.copy() }] : []),
  ];
}
