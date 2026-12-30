// Unsent messages, one per chat. The app keeps them as well, so they are still there after a restart.

const SOON = 300; // ms. The most that can get lost when the app is cut off
const NONE = { text: '', pictures: [], files: [] };

/** onLoad(id) is called when a saved message has come back. */
export function createDrafts({ bridge, onLoad }) {
  const drafts = new Map(); // agent id -> { text, pictures, files }
  const known = new Set(); // agents whose saved message has been asked for
  const loading = new Set();
  const sending = new Map(); // agent id -> how many of its messages are on their way
  const timers = new Map();

  const get = (id) => drafts.get(id) ?? NONE;

  function save(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const { text, pictures, files } = get(id);
    const ids = (all) => all.map((one) => one.id);
    // It fails when the chat has gone, and then there is nothing left to keep.
    return bridge.saveDraft(id, { text, pictures: ids(pictures), files: ids(files) }).catch(() => {});
  }

  function saveSoon(id) {
    if (timers.has(id) || loading.has(id) || sending.has(id)) return;
    timers.set(id, setTimeout(save, SOON, id));
  }

  function set(id, changes) {
    const next = { ...get(id), ...changes };
    if (next.text || next.pictures.length || next.files.length) drafts.set(id, next);
    else drafts.delete(id);
    saveSoon(id);
  }

  window.addEventListener('pagehide', () => {
    for (const id of [...timers.keys()]) save(id);
  });

  return {
    get,
    set,

    /** Fetches what was saved, the first time a chat is opened. */
    async load(id) {
      if (known.has(id)) return;
      known.add(id);
      loading.add(id);
      const saved = await bridge.draft(id).catch(() => null);
      loading.delete(id);
      if (!known.has(id)) return; // it has gone in the meantime
      const since = get(id);
      if (saved?.text || saved?.pictures.length || saved?.files.length) {
        drafts.set(id, { text: saved.text + since.text, pictures: [...saved.pictures, ...since.pictures], files: [...saved.files, ...since.files] });
        onLoad(id);
      }
      if (since !== NONE) saveSoon(id);
    },

    /** While a message is on its way the app holds on to it, in case it does not get there. */
    async whileSending(id, send) {
      if (timers.has(id)) save(id);
      sending.set(id, (sending.get(id) ?? 0) + 1);
      try {
        return await send();
      } finally {
        const left = sending.get(id) - 1;
        if (left) sending.set(id, left);
        else {
          sending.delete(id);
          if (known.has(id)) save(id);
        }
      }
    },

    /** The chat has left the map. A hidden one can come back, so what was written last is still saved. */
    forget(id) {
      if (timers.has(id)) save(id);
      drafts.delete(id);
      known.delete(id);
    },
  };
}
