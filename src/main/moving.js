// The app used to be called Event Horizon. This brings along what was saved under that name.
import { existsSync, renameSync } from 'node:fs';

export const NAME = 'AI Mission Control';
export const OLD_NAME = 'Event Horizon';

/** Moves the old data folder to its new place, once. Returns the folder to use. */
export function adoptFolder(old, current) {
  if (existsSync(current) || !existsSync(old)) return current;
  try {
    renameSync(old, current);
    return current;
  } catch {
    // Still open under the old name. Sharing the folder makes this start show that window, instead of splitting the data.
    return old;
  }
}
