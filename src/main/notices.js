// Notifications next to the clock. Windows shows one at a time for each tray icon, and a click only says that there was
// one. So they take turns, and it is known here which chat the one on screen is about.
//
// Not Electron's own Notification: because this app is not installed, that one writes itself into the registry and puts
// an entry in the Start menu that opens an empty Electron window.

const SETTLE = 300; // ms. Told to change its mind faster than this, Windows shows what was already taken back
const PATIENCE = 30_000; // ms. Then the next one comes, also when Windows never said that the last one has gone

export class Notices {
  #tray;
  #onOpen;
  #waiting = []; // { id, title, content, icon }
  #shown = null; // the one on screen
  #isUp = false; // Windows has said that it is there
  #isStale = false; // what it says is no longer true
  #missed = new Set(); // chats whose notice went by without a click
  #settling = 0;
  #timer = 0;

  /** onOpen(id) is called for a click, with the id the notice was added with. null: one of several older ones. */
  constructor(tray, onOpen) {
    this.#tray = tray;
    this.#onOpen = onOpen;
    tray.on('balloon-show', () => (this.#isUp = true));
    // Windows also says this of the one that a newer one takes the place of, before the newer one is up.
    tray.on('balloon-closed', () => this.#isUp && this.#gone());
    tray.on('balloon-click', () => this.#clicked());
  }

  /** A newer notice about the same chat takes the place of the older one. */
  add(notice) {
    this.#missed.delete(notice.id);
    const at = this.#waiting.findIndex((other) => other.id === notice.id);
    if (at >= 0) this.#waiting[at] = notice;
    else if (this.#shown?.id === notice.id) this.#waiting.unshift(notice);
    else this.#waiting.push(notice);
    if (this.#shown?.id === notice.id) this.#isStale = true;
    this.#settle();
  }

  /** What was said about this chat is no longer true. */
  drop(id) {
    this.#missed.delete(id);
    this.#waiting = this.#waiting.filter((other) => other.id !== id);
    if (this.#shown?.id !== id) return;
    this.#isStale = true;
    this.#settle();
  }

  /** The user is back and can see for themselves. */
  clear() {
    this.#waiting = [];
    this.#missed.clear();
    clearTimeout(this.#settling);
    this.#settling = 0;
    if (!this.#shown) return;
    this.#forget();
    this.#tray.removeBalloon();
  }

  #settle() {
    this.#settling ||= setTimeout(() => {
      this.#settling = 0;
      if (this.#shown && !this.#isStale) return;
      const notice = this.#waiting.shift();
      if (notice) this.#show(notice);
      else if (this.#shown) this.clear();
    }, SETTLE);
  }

  #show(notice) {
    this.#forget();
    this.#shown = notice;
    this.#timer = setTimeout(() => this.#gone(), PATIENCE);
    this.#tray.displayBalloon({ title: notice.title, content: notice.content, icon: notice.icon, noSound: true });
  }

  #forget() {
    this.#shown = null;
    this.#isUp = false;
    this.#isStale = false;
    clearTimeout(this.#timer);
  }

  #gone() {
    if (!this.#shown) return;
    if (!this.#isStale) this.#missed.add(this.#shown.id);
    this.#forget();
    this.#settle();
  }

  #clicked() {
    // Windows keeps older ones in its list at the side of the screen. It does not say which of those was clicked.
    const id = this.#shown?.id ?? (this.#missed.size === 1 ? [...this.#missed][0] : null);
    this.clear();
    this.#onOpen(id);
  }
}
