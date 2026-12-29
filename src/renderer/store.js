// The page's one copy of the truth. The scene and the panel both read from here.
export function createStore(bridge) {
  const agents = new Map();
  const transcripts = new Map(); // id -> { items, index, loaded, loading, older, fetching }
  const listeners = new Set();
  let selected = null;
  let shown = null; // { helper, entry }: the helper whose steps are open. It stays here when it leaves the map, until it is closed
  let auth = { state: 'checking', message: '' };

  const emit = (change) => {
    for (const fn of [...listeners]) fn(change);
  };

  const blank = () => ({ items: [], index: new Map(), loaded: false, loading: null, older: true, fetching: null });

  function transcript(id) {
    let entry = transcripts.get(id);
    if (!entry) {
      entry = blank();
      transcripts.set(id, entry);
    }
    return entry;
  }

  function upsert(entry, item) {
    const at = entry.index.get(item.id);
    if (at === undefined) {
      entry.index.set(item.id, entry.items.length);
      entry.items.push(item);
    } else {
      entry.items[at] = item;
    }
  }

  function fill(entry, saved) {
    // Anything that streamed in while this was loading is newer than the saved copy.
    const live = entry.items;
    entry.items = [];
    entry.index = new Map();
    for (const item of saved) upsert(entry, item);
    for (const item of live) upsert(entry, item);
    entry.loaded = true;
  }

  function followHelper({ id, helpers }) {
    if (!shown || id !== selected) return;
    const now = helpers.find((helper) => helper.id === shown.helper.id);
    // Gone without a word: the chat was closed, and the helper with it.
    const cut = { ...shown.helper, status: 'error', activity: 'Stopped' };
    if (now) shown.helper = now;
    else if (shown.helper.status === 'working') shown.helper = cut;
    else return;
    emit({ type: 'helper', id });
  }

  bridge.onEvent((event) => {
    if (event.type === 'agent') {
      agents.set(event.agent.id, event.agent);
      emit({ type: 'agent', id: event.agent.id });
      followHelper(event.agent);
    } else if (event.type === 'removed') {
      agents.delete(event.id);
      transcripts.delete(event.id);
      if (selected === event.id) api.select(null);
      emit({ type: 'removed', id: event.id });
    } else if (event.type === 'item') {
      upsert(transcript(event.id), event.item);
      emit({ type: 'item', id: event.id, item: event.item });
    } else if (event.type === 'helper') {
      if (event.id !== selected || event.helperId !== shown?.helper.id) return;
      upsert(shown.entry, event.item);
      emit({ type: 'helper-item', id: event.id, item: event.item });
    } else if (event.type === 'delta') {
      const entry = transcript(event.id);
      const at = entry.index.get(event.itemId);
      if (at === undefined) return;
      const item = { ...entry.items[at], text: entry.items[at].text + event.text };
      entry.items[at] = item;
      emit({ type: 'delta', id: event.id, item, text: event.text });
    } else if (event.type === 'history') {
      transcripts.delete(event.id);
      if (selected === event.id) api.loadTranscript(event.id).catch(() => {}); // opening it again tries once more
    } else if (event.type === 'auth') {
      auth = event.auth;
      emit({ type: 'auth', id: null });
    }
  });

  const api = {
    agents,
    get selected() {
      return selected;
    },
    get auth() {
      return auth;
    },
    /** The helper to show instead of the conversation, or null. */
    get helper() {
      return shown?.helper ?? null;
    },
    get helperItems() {
      return shown?.entry.items ?? [];
    },
    get helperLoaded() {
      return shown?.entry.loaded ?? false;
    },
    items: (id) => transcripts.get(id)?.items ?? [],
    isLoaded: (id) => transcripts.get(id)?.loaded ?? false,

    async load() {
      for (const agent of await bridge.list()) {
        if (!agents.has(agent.id)) agents.set(agent.id, agent);
      }
      emit({ type: 'agent', id: null });
      auth = await bridge.auth();
      emit({ type: 'auth', id: null });
    },

    loadTranscript(id) {
      const entry = transcript(id);
      if (entry.loaded) return Promise.resolve();
      entry.loading ??= bridge
        .transcript(id)
        .then((saved) => {
          fill(entry, saved);
          emit({ type: 'items', id });
        })
        .finally(() => {
          entry.loading = null;
        });
      return entry.loading;
    },

    /** Whether there can be more of this chat before what is here. */
    hasOlder: (id) => transcripts.get(id)?.older ?? false,

    /** Puts the part before what is here in front of it. Resolves with whether there can be more. */
    loadOlder(id) {
      const entry = transcripts.get(id);
      if (!entry?.loaded || !entry.older) return Promise.resolve(false);
      entry.fetching ??= bridge
        .older(id)
        .then(({ items, more }) => {
          if (transcripts.get(id) !== entry) return false; // the chat is gone, or starts over
          const before = items.filter((item) => !entry.index.has(item.id));
          entry.items = [...before, ...entry.items];
          entry.index = new Map(entry.items.map((item, at) => [item.id, at]));
          entry.older = more;
          emit({ type: 'older', id, items: before });
          return more;
        })
        .finally(() => {
          entry.fetching = null;
        });
      return entry.fetching;
    },

    /** What the open helper has done so far. Asked again for a command, whose output does not arrive by itself. */
    async loadHelper() {
      const at = shown;
      const items = await bridge.helper(selected, at.helper.id);
      if (shown !== at) return;
      if (at.helper.kind === 'command') at.entry = blank();
      fill(at.entry, items);
      emit({ type: 'helper-items', id: selected });
    },

    /** Opens an agent, or what one of its helpers has done. Without a helper it is the conversation again. */
    select(id, helperId = null) {
      const next = id !== null && agents.has(id) ? id : null;
      const helper = agents.get(next)?.helpers.find((entry) => entry.id === helperId) ?? null;
      const moved = next !== selected;
      const turned = helper?.id !== shown?.helper.id;
      if (!moved && !turned) return;
      selected = next;
      shown = helper && { helper, entry: blank() };
      if (moved) emit({ type: 'select', id: next });
      if (turned || helper) emit({ type: 'helper', id: next });
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}
