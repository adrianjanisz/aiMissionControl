// The page's one copy of the truth. The scene and the panel both read from here.
export function createStore(bridge) {
  const agents = new Map();
  const transcripts = new Map(); // id -> { items, index, loaded, loading }
  const listeners = new Set();
  let selected = null;
  let auth = { state: 'checking', message: '' };

  const emit = (change) => {
    for (const fn of [...listeners]) fn(change);
  };

  function transcript(id) {
    let entry = transcripts.get(id);
    if (!entry) {
      entry = { items: [], index: new Map(), loaded: false, loading: null };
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

  bridge.onEvent((event) => {
    if (event.type === 'agent') {
      agents.set(event.agent.id, event.agent);
      emit({ type: 'agent', id: event.agent.id });
    } else if (event.type === 'removed') {
      agents.delete(event.id);
      transcripts.delete(event.id);
      if (selected === event.id) api.select(null);
      emit({ type: 'removed', id: event.id });
    } else if (event.type === 'item') {
      upsert(transcript(event.id), event.item);
      emit({ type: 'item', id: event.id, item: event.item });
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
          // Anything that streamed in while this was loading is newer than the saved copy.
          const live = entry.items;
          entry.items = [];
          entry.index = new Map();
          for (const item of saved) upsert(entry, item);
          for (const item of live) upsert(entry, item);
          entry.loaded = true;
          emit({ type: 'items', id });
        })
        .finally(() => {
          entry.loading = null;
        });
      return entry.loading;
    },

    select(id) {
      const next = id !== null && agents.has(id) ? id : null;
      if (next === selected) return;
      selected = next;
      emit({ type: 'select', id: next });
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}
