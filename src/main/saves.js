// Agents and their transcripts, kept as plain JSON in the app's data folder.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DELAY = 700;

export class Saves {
  #dir;
  #waiting = new Map(); // file -> { timer, read }

  constructor(dir) {
    this.#dir = dir;
    mkdirSync(path.join(dir, 'transcripts', 'removed'), { recursive: true });
  }

  #agentsFile = () => path.join(this.#dir, 'agents.json');
  #itemsFile = (id) => path.join(this.#dir, 'transcripts', `${id}.json`);

  #read(file) {
    if (!existsSync(file)) return [];
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(value)) return value;
    } catch {
      // Fall through: keep the damaged file so nothing is lost for good.
    }
    renameSync(file, `${file}.damaged-${Date.now()}`);
    return [];
  }

  #write(file, value) {
    // Write beside it, then swap, so a crash never leaves half a file.
    writeFileSync(`${file}.tmp`, JSON.stringify(value));
    renameSync(`${file}.tmp`, file);
  }

  #later(file, read) {
    if (this.#waiting.has(file)) return;
    const timer = setTimeout(() => this.#now(file), DELAY);
    this.#waiting.set(file, { timer, read });
  }

  #now(file) {
    const job = this.#waiting.get(file);
    if (!job) return;
    clearTimeout(job.timer);
    this.#waiting.delete(file);
    try {
      this.#write(file, job.read());
    } catch (error) {
      console.error(`Could not save ${path.basename(file)}: ${error.message}`);
    }
  }

  loadAgents = () => this.#read(this.#agentsFile());
  loadItems = (id) => this.#read(this.#itemsFile(id));

  /** `read` runs when the save happens, so it always writes the newest state. */
  saveAgents = (read) => this.#later(this.#agentsFile(), read);
  saveItems = (id, read) => this.#later(this.#itemsFile(id), read);

  /** The chat leaves the map but its transcript is only set aside. */
  setAside(id) {
    const file = this.#itemsFile(id);
    this.#now(file);
    if (existsSync(file)) renameSync(file, path.join(this.#dir, 'transcripts', 'removed', `${id}.json`));
  }

  flush() {
    for (const file of [...this.#waiting.keys()]) this.#now(file);
  }
}
