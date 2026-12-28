// Remembers which song plays in the background: the app's own, or a file the user chose. The file stays where it is.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SONG_TYPES = ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus'];

export class Music {
  #file;
  #saved = { song: '', own: false };

  constructor(file) {
    this.#file = file;
    try {
      const { song, own } = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof song === 'string') this.#saved = { song, own: own === true };
    } catch {
      // Nothing chosen yet.
    }
  }

  /** The user's file, or '' when there is none or it has been moved. */
  get song() {
    const { song } = this.#saved;
    return song && statSync(song, { throwIfNoEntry: false })?.isFile() ? song : '';
  }

  get current() {
    const { song } = this;
    return { song: path.parse(song).name, own: this.#saved.own && song !== '' };
  }

  choose(song) {
    this.#save({ song, own: true });
  }

  use(own) {
    this.#save({ ...this.#saved, own });
  }

  #save(next) {
    this.#saved = next;
    mkdirSync(path.dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, JSON.stringify(next));
  }
}
