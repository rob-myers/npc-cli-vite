import { frontierConfig } from "../const.env";
import { lightAngles, type PlayerLight } from "./player-light";

/**
 * How far the player can see ahead, in metres — read off the light's own sweep, which has already
 * cast every direction on the GPU. The furthest of a fan `frontierConfig.halfDeg` either side of the
 * facing, since one ray flickers as they turn past a jamb. Read only after a fresh sweep, and at
 * most once per `frontierConfig.readMinMs`; the read is asynchronous, so the answer is a frame or so
 * behind, which the eased camera never notices — provided a frame follows, hence `onRead`, since
 * under a demand frameloop the frames may have stopped. Not eased here: `WorldView`'s `easeFrontier`
 * eases the zoom and pan towards it, once only, so they land together
 */
export function createPlayerFrontier(getLight: () => PlayerLight, onRead: () => void): PlayerFrontier {
  const halfCount = Math.round((lightAngles * frontierConfig.halfDeg) / 360);
  const table = new Float32Array(lightAngles);
  /** The frontier vector as it stands now. `null` until first read */
  let ahead: null | { x: number; z: number } = null;
  let pending = false;
  let readSweep = 0;
  let lastReadMs = 0;
  /** Bumped by `reset`, so a read issued before it is dropped */
  let epoch = 0;

  const frontier: PlayerFrontier = {
    reach: null,
    ahead(out) {
      if (ahead === null) return false;
      out.x = ahead.x;
      out.z = ahead.z;
      return true;
    },
    reset() {
      frontier.reach = null;
      ahead = null;
      epoch++;
    },
    update(rotationY, far, lookReach) {
      const lookAngle = -rotationY - Math.PI / 2; // three's rotation-Y to an angle in world XZ
      const sweeps = getLight().getSweeps();
      if (sweeps === 0) {
        frontier.reach = null;
        ahead = null;
        return;
      }

      const nowMs = performance.now();
      // a far look's replaces it, so no read whilst one is up
      if (far === null && pending === false && sweeps !== readSweep && nowMs - lastReadMs >= frontierConfig.readMinMs) {
        const read = getLight().readTable(table);
        if (read !== null) {
          pending = true;
          readSweep = sweeps;
          lastReadMs = nowMs;
          // the facing as an index into the table — see `player-light`'s `litFrom`
          const centre = Math.round((((lookAngle / (2 * Math.PI)) % 1) + 1) * lightAngles);
          const readEpoch = epoch;
          read.then(
            () => {
              pending = false;
              if (readEpoch !== epoch) return;
              let furthest = 0;
              for (let i = -halfCount; i <= halfCount; i++) {
                furthest = Math.max(furthest, table[(centre + i + lightAngles) % lightAngles]);
              }
              // a frame only for news, else a slow read's frame would ask for the next forever
              if (furthest !== frontier.reach) onRead();
              frontier.reach = furthest;
            },
            (error) => {
              pending = false;
              console.warn("player-frontier: reading the sweep back failed", error);
            },
          );
        }
      }

      if (frontier.reach === null) return;
      ahead ??= { x: 0, z: 0 };
      // a far look's own, never swapped for the light's, which would jump
      if (far !== null) {
        [ahead.x, ahead.z] = [far.x, far.z];
      } else {
        const reach = Math.min(frontier.reach, lookReach ?? Infinity);
        [ahead.x, ahead.z] = [Math.cos(lookAngle) * reach, Math.sin(lookAngle) * reach];
      }
    },
  };
  return frontier;
}

export type PlayerFrontier = {
  /** Metres ahead the player can see, up to `lightRadius` — `null` whilst the light is off or unread */
  reach: null | number;
  /** The vector from the player to their frontier now, into `out` — `false`, and untouched, whilst unread */
  ahead(out: { x: number; z: number }): boolean;
  /** Forgets the reading, e.g. on a teleport: the camera, easing to it, would carry the view past them */
  reset(): void;
  /**
   * Reads the sweep when there is a fresh one.
   * A look nearer than it, `lookReach`, caps it. A far look's `far` replaces it. Call once per frame, after the sweep
   */
  update(rotationY: number, far: null | { x: number; z: number }, lookReach: null | number): void;
};
