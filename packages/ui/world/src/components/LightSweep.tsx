import type { UseStateRef } from "@npc-cli/util";
import { useFrame } from "@react-three/fiber";
import { useContext, useEffect, useRef } from "react";
import type * as THREE from "three/webgpu";
import type { Polyline } from "./Debug";
import type { State as WorldState } from "./World";
import { WorldContext } from "./world-context";

/**
 * Runs the player light's sweep each frame, before the render — see `service/player-light` —
 * and reads the player's frontier off it — see `service/player-frontier`
 */
export default function LightSweep() {
  const w = useContext(WorldContext);
  /** What the rays overlay last drew of the frontier, so an unmoved one is not redrawn */
  const drawn = useRef("");

  useEffect(() => {
    // the walls never move, so they are read once per map — the doors are read per frame, being
    // few and the only occluders that change
    w.gms.length > 0 && w.gmsData !== undefined && w.view.playerLight.syncWalls(w.gms, w.gmsData);
  }, [w.gmsHash, w.gmsData]);

  useFrame((root) => {
    const renderer = root.gl as unknown as THREE.WebGPURenderer;
    const player = w.player?.get();
    w.view.playerLight.update(
      renderer,
      player === undefined ? null : (w.portals?.lightFrom(player.key) ?? player.position), // in a portal, from before it
      player?.rotation.y ?? 0,
      w.d ?? emptyDoors,
      w.door?.openRatioArray ?? emptyOpenRatios,
      w.view.fadeRoomsFx.mode === "sight",
    );
    // and how far ahead they can see, off the sweep just dispatched — only whilst it is wanted
    if (player !== undefined && w.view.framesFrontier()) {
      /** A far look, aiming too, extends it a little past the first wall. Any other look caps it */
      const far = w.player.farAhead(tmpFar) ? tmpFar : null;
      // the way their head faces, which is not always their body's
      w.view.playerFrontier.update(player.lookY, far, w.player.farInForce() ? null : w.player.lookReach());
    }
    // the rays overlay draws the frontier the camera frames
    const line = w.debug?.raysShown === true ? frontierLineOf(w) : null;
    const at = line === null ? "" : `${line.points.flat().map((n) => n.toFixed(2))}${line.color}`;
    if (at === drawn.current) return;
    drawn.current = at;
    w.debug?.setPolylines([["frontier", line]]);
  }, -2);

  return null;
}

/** The player's frontier as the rays overlay draws it: from their select ring, so their body hides none of it */
function frontierLineOf(w: UseStateRef<WorldState>): null | Polyline {
  const player = w.player?.get();
  if (player === undefined || w.view.playerFrontier.ahead(tmpAhead) === false) return null;
  const { x, z } = player.position;
  const length = Math.hypot(tmpAhead.x, tmpAhead.z) || 1;
  const from = Math.min(w.rings?.radiusOf(player.key) ?? 0, length) / length;
  return {
    ...frontierLineStyle,
    points: [
      [x + tmpAhead.x * from, z + tmpAhead.z * from, frontierLineY],
      [x + tmpAhead.x, z + tmpAhead.z, frontierLineY],
    ],
    color: w.player.farInForce() !== null ? "#40b0ff" : "#ffffff",
  };
}

const emptyOpenRatios = new Float32Array(0);
const tmpFar = { x: 0, z: 0 };
const tmpAhead = { x: 0, z: 0 };
/** The frontier's look in the rays overlay */
const frontierLineStyle = { width: 0.012, opacity: 0.8, discRadius: 0.012, startDisc: 0.03, arrow: 0.12 };
/** Metres up the rays overlay draws the frontier: just off the floor, a little over its rays */
const frontierLineY = 0.13;
const emptyDoors: Record<string, Geomorph.DoorState> = {};
