import { type ThemeName, themeApi } from "@npc-cli/theme";
import { spotQuery } from "./perception.main";

/** A regular polygon about `to` with a corner for each npc, else a line to it, and how they get there. The nav worker plans it: see `worker/squad.ts` */
export async function planSquad(
  ct: Pick<JshCli.RunArg, "api" | "w">,
  npcs: JshCli.Npc[],
  to: JshCli.PointAnyFormat,
): Promise<SquadPlan> {
  const { w } = ct;
  const room = w.findRoomContaining(to, true);
  if (room === null) throw Error("not in a room");
  const point = w.helper.parseGroundPoint(to);
  const near = w.e.navNear(point);
  /** The nearest may be through a wall: the worker then goes by the room's spots */
  const inRoom = near !== null && w.findRoomContaining(near, true)?.grKey === room.grKey;

  const stood = w.npc.near.inReachOf(room).filter((npc) => npcs.includes(npc) === false && npc.isMoving() === false);
  const locked = Object.values(w.d).flatMap((door) => (door.locked ? door.gdKey : []));
  const [answer] = await spotQuery(ct, [
    {
      q: "squad",
      npcs: npcs.map((npc) => ({
        point: npc.point,
        radius: npc.agentRadius,
        speed: npc.anim.maxSpeedFor(),
        blockedGdKeys: locked.filter((gdKey) => w.e.npcCanAccess(npc.key, gdKey) === false),
      })),
      to: inRoom ? near : { x: point.x, y: point.y },
      grKey: room.grKey,
      others: stood.map((npc) => ({ point: npc.point, radius: npc.agentRadius })),
    },
  ]);
  if (answer === null || !("corners" in answer))
    throw Error(answer !== null && "error" in answer ? answer.error : "not answered");
  return answer;
}

/** Draws a plan's polygon or line, and routes till the next, or with `null` clears them */
export function drawSquad(w: JshCli.WorldState, key: string, plan: null | SquadPlan) {
  const prefix = `squad-debug/${key}/`;
  const gone = [...w.debug.polylines.keys()].filter((key) => key.startsWith(prefix));
  if (plan === null && gone.length === 0) return;
  const ink = palette[themeApi.getName()];
  const { corners, inLine, routes } = plan ?? { corners: [], inLine: true, routes: [] };
  const lines = [
    { points: inLine ? corners : [...corners, corners[0]], color: ink.polygon, discRadius: 0.1 },
    ...routes.map((points) => ({ points, color: ink.route, discRadius: 0 })),
  ];
  w.debug.setPolylines([
    ...gone.map((key) => [key, null] as const),
    ...(plan === null ? [] : lines).map(
      ({ points, ...style }, i) => [`${prefix}${i}`, { width: 0.02, ...style, points: points.map(drawPoint) }] as const,
    ),
  ]);
  w.r3f?.invalidate();
}

/** A ground point a little off the floor */
const drawPoint = ({ x, y }: Geom.VectJson): [number, number, number] => [x, y, 0.05];

type SquadPlan = Extract<WW.SpotAnswer, { corners: unknown }>;

const palette: Record<ThemeName, { polygon: string; route: string }> = {
  dark: { polygon: "#40d080", route: "#4080f0" },
  light: { polygon: "#00b040", route: "#0050ff" },
};
