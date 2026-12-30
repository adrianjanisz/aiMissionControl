// The only door between the page and the computer. Each name here is checked again in main.js.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const METHODS = [
  'list', 'transcript', 'older', 'watch', 'create', 'send', 'prepare', 'addPicture', 'removePicture', 'removeFile', 'draft', 'saveDraft', 'places', 'lookBack', 'goBack', 'putBack', 'interrupt', 'helper', 'stopHelper', 'respond', 'rename', 'setMode', 'markSeen', 'remove',
  'hide', 'hidden', 'unhide',
  'models', 'commands', 'setModel', 'setEffort', 'removal', 'pickFolder', 'openFolder', 'openInClaude', 'openLink', 'linkMenu', 'findFiles', 'openFile', 'fileMenu', 'limits', 'auth', 'signIn',
  'speech', 'speechDownload', 'speechCancel', 'music', 'pickSong', 'useSong',
];

const MOST_BYTES = 100_000_000; // of a file that has no place on this PC, so it has to be copied

async function call(method, ...args) {
  const reply = await ipcRenderer.invoke('call', method, args);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
}

// `npm run demo` leaves the bridge out, and the page falls back to its fake agents.
if (!process.argv.includes('--demo')) {
  const bridge = {
    onEvent(callback) {
      const listen = (_event, payload) => callback(payload);
      ipcRenderer.on('event', listen);
      return () => ipcRenderer.removeListener('event', listen);
    },
  };
  for (const method of METHODS) bridge[method] = (...args) => call(method, ...args);
  // Where a file is can only be read from one that was really dropped, pasted or chosen. So the page cannot name a path
  // as if the user had added it.
  bridge.addFile = async (id, file) => {
    const path = webUtils.getPathForFile(file);
    if (!path && file.size > MOST_BYTES) throw new Error('it is larger than 100 MB. Save it on this PC first.');
    return call('addFile', id, { path, name: file.name, data: path ? null : await file.arrayBuffer() });
  };
  contextBridge.exposeInMainWorld('bridge', bridge);
}
