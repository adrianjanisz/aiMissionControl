// Chats that work in the same folder belong together. The first sits in the middle, the others circle it like large
// moons, and the whole system shares one place on the map.
import { Vector3 } from 'three';
import { placeAt, seatAt } from './layout.js';
import { seededRandom } from './palette.js';

/** What an agent is grouped by. Without a folder it is on its own. */
export const folderKey = (agent) => (agent.cwd ? agent.cwd.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase() : `alone ${agent.id}`);

export class System {
  constructor(slot) {
    this.slot = slot;
    this.home = placeAt(slot);
    this.rest = this.home.clone(); // the middle, right now
    // Its way around the hole passes through home and leans as little as it can.
    this.normal = new Vector3(0, 1, 0).addScaledVector(this.home.clone().normalize(), -this.home.y / this.home.length()).normalize();
    this.along = new Vector3().crossVectors(this.normal, this.home);
    const random = seededRandom(slot + 17);
    this.phase = random() * Math.PI * 2;
    this.pace = 0.8 + random() * 0.4;
  }

  /** Drifts to and fro, never far enough to meet a neighbour. */
  update(time, calm) {
    const sway = calm ? 0 : Math.sin(time * 0.045 * this.pace + this.phase) * 0.036;
    this.rest.copy(this.home).multiplyScalar(Math.cos(sway)).addScaledVector(this.along, Math.sin(sway));
  }

  /** From the middle to a seat, `ahead` radians further along its circle. Also writes the way it is heading. */
  reach(seat, ahead, out, heading) {
    if (seat === 0) {
      heading?.set(0, 0, 0);
      return out.set(0, 0, 0);
    }
    const { angle, radius, right, up } = seatAt(this.slot, seat);
    const cos = Math.cos(angle + ahead) * radius, sin = Math.sin(angle + ahead) * radius;
    heading?.set(0, 0, 0).addScaledVector(right, -sin).addScaledVector(up, cos);
    return out.set(0, 0, 0).addScaledVector(right, cos).addScaledVector(up, sin);
  }
}
