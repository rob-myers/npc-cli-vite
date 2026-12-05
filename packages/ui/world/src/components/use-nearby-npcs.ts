import { type UseStateRef, useStateRef } from "@npc-cli/util";
import type { Npc } from "./npc";
import type { State as WorldState } from "./World";

/** The npcs near another, a room or a door: the candidates before a test of one's own, e.g. a ray. Mounted at `w.npc.near` */
export default function useNearbyNpcs(w: UseStateRef<WorldState>) {
  const state = useStateRef(
    (): State => ({
      reach: { graph: null, seen: -1, rooms: new Map() },

      anyBeside(npcKey, within) {
        const [neis, withinSq] = [w.n[npcKey]?.agent?.neis, within ** 2];
        return neis?.some(({ agentId, dist }) => dist < withinSq && w.npc.byAgentId[agentId] !== undefined) === true;
      },
      atDoors(npcKey, out = []) {
        for (const gdKey of w.e.npcToDoors[npcKey]?.nearby ?? [])
          for (const key of w.e.doorToNpcs[gdKey]?.nearby ?? []) {
            const npc = key === npcKey ? undefined : w.n[key];
            if (npc !== undefined && out.includes(npc) === false) out.push(npc);
          }
        return out;
      },
      beside(npcKey, within) {
        const neis = w.n[npcKey]?.agent?.neis ?? [];
        return neis.flatMap(({ agentId, dist: distSq }) => {
          const npc = w.npc.byAgentId[agentId];
          return npc === undefined || distSq >= within ** 2 ? [] : [{ npc, dist: Math.sqrt(distSq) }];
        });
      },
      inReach(npcKey, doors = 1) {
        const at = w.npc.npcToRoom.get(npcKey);
        return at === undefined ? [] : state.inReachOf(at, doors, npcKey);
      },
      inReachOf(at, doors = 1, exclude) {
        return state.inRooms(doors === 0 ? [at] : state.roomsInReach(at, doors), exclude);
      },
      inRooms(rooms, exclude, out = []) {
        out.length = 0;
        for (const { gmId, roomId } of rooms)
          for (const key of w.npc.roomToNpcs[gmId]?.[roomId] ?? []) {
            const npc = key === exclude ? undefined : w.n[key];
            if (npc !== undefined) out.push(npc);
          }
        return out;
      },
      roomsInReach(at, doors) {
        const { reach } = state;
        if (reach.graph !== w.gmRoomGraph || reach.seen !== w.door.seenChanges) {
          [reach.graph, reach.seen] = [w.gmRoomGraph, w.door.seenChanges];
          reach.rooms.clear();
        }
        const key = `${at.grKey} ${doors}`;
        let rooms = reach.rooms.get(key);
        if (rooms !== undefined) return rooms;
        // their room is depth 0, its connectors 1, the rooms beyond those 2
        rooms =
          w.gmRoomGraph.getNode(at.grKey) === null
            ? []
            : w.gmRoomGraph
                .getReachableUpTo(at.grKey, (node, depth) =>
                  node.type === "room" ? depth >= doors * 2 : node.type !== "door" || !w.door.isSeenThrough(node.gdKey),
                )
                .filter((node) => node.type === "room");
        reach.rooms.set(key, rooms);
        return rooms;
      },
    }),
  );
  return state;
}

export type State = {
  /** `roomsInReach`'s cache, by room and doors */
  reach: {
    graph: null | WorldState["gmRoomGraph"];
    seen: number;
    rooms: Map<string, { gmId: number; roomId: number }[]>;
  };

  /** Whether any of the crowd's neighbours of `npcKey` is within `within` metres, as `beside` but making no list */
  anyBeside(npcKey: string, within: number): boolean;
  /** Others near any door `npcKey` is near, either side, added to `out` bar those in it already */
  atDoors(npcKey: string, out?: Npc[]): Npc[];
  /** The crowd's neighbours of `npcKey` within `within` metres, unsorted. Walls are ignored, and an npc without an agent has none */
  beside(npcKey: string, within: number): { npc: Npc; dist: number }[];
  /** Others in the room of `npcKey`, or in rooms up to `doors` doors away (default `1`) through doors seen through */
  inReach(npcKey: string, doors?: number): Npc[];
  /** As `inReach`, from room `at`, bar `exclude` */
  inReachOf(at: Geomorph.GmRoomId, doors?: number, exclude?: string): Npc[];
  /** The npcs in `rooms`, bar `exclude`, written to `out` (cleared first) */
  inRooms(rooms: Iterable<{ gmId: number; roomId: number }>, exclude?: string, out?: Npc[]): Npc[];
  /** The rooms up to `doors` doors from `at` through doors seen through, `at` included. Cached until a door or the map changes */
  roomsInReach(at: Geomorph.GmRoomId, doors: number): { gmId: number; roomId: number }[];
};
