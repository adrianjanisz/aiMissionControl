// The only door between the page and the computer. Each name here is checked again in main.js.
const { contextBridge, ipcRenderer } = require('electron');

const METHODS = [
  'list', 'transcript', 'older', 'watch', 'create', 'send', 'prepare', 'addPicture', 'removePicture', 'draft', 'saveDraft', 'interrupt', 'helper', 'stopHelper', 'respond', 'rename', 'setMode', 'markSeen', 'remove',
  'hide', 'hidden', 'unhide',
  'models', 'commands', 'setModel', 'setEffort', 'removal', 'pickFolder', 'openFolder', 'openInClaude', 'openLink', 'linkMenu', 'limits', 'auth', 'signIn',
  'speech', 'speechDownload', 'speechCancel', 'music', 'pickSong', 'useSong',
];

// `npm run demo` leaves the bridge out, and the page falls back to its fake agents.
if (!process.argv.includes('--demo')) {
  const bridge = {
    onEvent(callback) {
      const listen = (_event, payload) => callback(payload);
      ipcRenderer.on('event', listen);
      return () => ipcRenderer.removeListener('event', listen);
    },
  };
  for (const method of METHODS) {
    bridge[method] = async (...args) => {
      const reply = await ipcRenderer.invoke('call', method, args);
      if (reply.error) throw new Error(reply.error);
      return reply.value;
    };
  }
  contextBridge.exposeInMainWorld('bridge', bridge);
}
