import type { UseStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { decorCuboidHeight, type ItemKind, inventoryConfig, sguToWorldScale } from "../const.env";
import { boxBody } from "../service/corpse-body";
import { isGunKind } from "../service/gun-model";
import { addAmmo, ammoOf, roomForAmmo } from "./gun-ammo";
import { crossesDoorway } from "./npc-over-body";
import { onTopAt, type Surface, type SurfaceEdge, surfacesIn } from "./surfaces";
import type { State as WorldState } from "./World";

/**
 * Starts taking a runtime decor with `meta.item` off the map — `false` if it is no item, in another room, or they have no room.
 * At their limit of guns, the gun in hand goes down where it lay, and it is taken into their hand
 */
export function takeItem(w: UseStateRef<WorldState>, npcKey: string, decorKey: string): boolean {
  const def = w.decor.runtime.defByKey[decorKey];
  const kind = def?.meta?.item as ItemKind;
  const npc = w.n?.[npcKey];
  if (def === undefined || npc === undefined || inventoryConfig.kinds.includes(kind) === false) return false;
  if (def.type !== "quad" && def.type !== "point") return false;
  const swap = w.e.swapsFor(npcKey, kind);
  if (cannotTake(w, npcKey, def, swap)) return false;
  const { bounds, meta } = w.decor.runtime.byKey[decorKey];
  const room = w.npc.npcToRoom.get(npcKey);
  if (room?.gmId !== meta.gmId || room?.roomId !== meta.roomId) return false; // not through a wall
  const at = { ...bounds.center, y3d: Number(def.y3d) || 0 };
  /** A gun that goes into their hand, having none or swapping: taken with that hand */
  const toHand = isGunKind(kind) && (w.e.gunOf(npcKey) === undefined || swap !== undefined);
  w.e.handle(npcKey, () =>
    w.e.reachFor(npc, "pick_up", at, () => take(w, npcKey, def, at, swap), toHand ? "right" : undefined),
  );
  return true;
}

/** Whether they cannot take `def`: no room for it nor a gun to `swap`, or no room for its ammo. The player is told why */
function cannotTake(w: UseStateRef<WorldState>, npcKey: string, def: Geomorph.DecorDef, swap?: Geomorph.DecorDef) {
  const kind = def.meta?.item as ItemKind;
  const refuse = (why: string) => (npcKey === w.player.key && w.hud?.say(why), true);
  if (w.e.hasRoomFor(npcKey, kind) === false && swap === undefined)
    return refuse(isGunKind(kind) && w.e.hasItem(npcKey, kind) ? `already have a ${kind}` : "inventory full");
  const ammo = kind === "ammo" ? ammoOf(def.meta?.ammo) : null;
  if (ammo !== null && roomForAmmo(w, npcKey, ammo) === 0) return refuse(`can carry no more ${ammo}`);
  return false;
}

/**
 * As their hand gets there, `def` is theirs, if still there with room for it, or still the gun to `swap`: ammo into their
 * spares, the rest left in its case, else into what they carry, the gun swapped out put down where it lay
 */
function take(
  w: UseStateRef<WorldState>,
  npcKey: string,
  def: Geomorph.DecorDef,
  at: Geom.VectJson & { y3d: number },
  swap?: Geomorph.DecorDef,
) {
  const had = (w.e.carried[npcKey] ??= { items: [] });
  const kind = def.meta?.item as ItemKind;
  if (w.decor.runtime.defByKey[def.key] !== def) return;
  if (swap === undefined ? w.e.hasRoomFor(npcKey, kind) === false : had.items.includes(swap) === false) return;
  const ammo = kind === "ammo" ? ammoOf(def.meta?.ammo) : null;
  const count = Number(def.meta?.count) || 0;
  /** Ammo they had no room for, left in the case */
  const rest = ammo === null ? 0 : count - addAmmo(w, npcKey, ammo, count);
  /** Its key, unless one they carry has it: a key on the map is unique only there */
  let key = def.key;
  for (let i = 1; had.items.some((item) => item.key === key && item !== swap); i++) key = `${kind}-${i}`;
  if (ammo === null) had.items.push({ ...structuredClone(def), key });
  w.decor.remove(def.key);
  if (rest > 0) w.decor.create({ ...def, meta: { ...def.meta, count: rest } });
  const drawn = swap !== undefined && w.guns?.holds(npcKey) === true;
  if (swap !== undefined) {
    had.items.splice(had.items.indexOf(swap), 1);
    had.hand = key;
    w.decor.create(swappedAt(w, swap, def, at));
  }
  w.e.onCarriedChange(npcKey);
  if (drawn) w.guns?.drawAtOnce(npcKey); // in hand, as the gun it replaced was
  w.events.next({ key: "item-handled", npcKey, kind, taken: true, floor: at.y3d === 0, ammo: ammo ?? undefined });
}

/** `gun` lying where `taken` lay, its middle `at`, turned as it was */
function swappedAt(
  w: UseStateRef<WorldState>,
  gun: Geomorph.DecorDef,
  taken: Geomorph.DecorDef,
  at: Geom.VectJson & { y3d: number },
): Geomorph.DecorDef {
  const base = at.y3d - Number(taken.meta?.h ?? decorCuboidHeight);
  const linear = taken.type === "quad" ? (taken.transform?.slice(0, 4) as DropSpot["linear"]) : undefined;
  const lie = typeof taken.meta?.lie === "number" ? taken.meta.lie : undefined;
  const { lie: _, ...meta } = gun.meta ?? {};
  const turned = { ...gun, meta: lie === undefined ? meta : { ...meta, lie } } as Geomorph.DecorDef;
  return getItemDefAt(w, turned, { x: at.x, y: at.y, y3d: base, linear });
}

/**
 * Given a gun with no room for it, their gun in hand, `gun`, is put down at their feet at once, else with nowhere to
 * put it taken away. Whether it was drawn and raised, so the new one takes its place as it was — see `drawInPlace`
 */
export function dropForSwap(w: UseStateRef<WorldState>, npcKey: string, gun: Geomorph.DecorDef) {
  const npc = w.n?.[npcKey];
  const was = { stowed: w.guns?.isStowed(npcKey) !== false, raised: w.guns?.isArmed(npcKey) === true };
  w.guns?.disarm(npcKey);
  if (npc === undefined || dropItem(w, npcKey, gun.key, { ...npc.point }) === false) {
    const items = w.e.carried[npcKey]?.items ?? [];
    items.splice(items.indexOf(gun), 1);
  }
  return was;
}

/** Their gun `decorKey` in hand in place of one put down for it, drawn and raised as that was — see `dropForSwap` */
export function drawInPlace(
  w: UseStateRef<WorldState>,
  npcKey: string,
  decorKey: string,
  was: ReturnType<typeof dropForSwap>,
) {
  w.e.setHand(npcKey, decorKey);
  if (was.stowed || w.guns === undefined) return;
  const raise = was.raised ? () => w.guns.arm(npcKey) : undefined;
  if (w.guns.isStowed(npcKey)) w.guns.unstow(npcKey, raise);
  else raise?.(); // in hand already, lowered
}

/**
 * Starts putting an item of theirs (by its key, or the first of a kind) down, or revokes `psi`. `false` with nowhere it fits.
 * Given `at`, it is let go of at once, on the floor nearest there, a gun lying `at.lie`
 */
export function dropItem(
  w: UseStateRef<WorldState>,
  npcKey: string,
  name: string,
  at?: Geom.VectJson & { lie?: number },
): boolean {
  const had = w.e.carried[npcKey];
  if (had === undefined) return false;
  if (name === "psi") {
    if (had.psi !== true) return false;
    delete had.psi;
    w.e.setPsi(false, npcKey);
    w.e.onCarriedChange(npcKey);
    return true;
  }
  const def = had.items.find((def) => def.key === name || def.meta?.item === name);
  const npc = w.n?.[npcKey];
  if (def === undefined || npc === undefined) return false;
  const spot = at === undefined ? getDropSpot(w, npcKey, def) : getSpotNear(w, npcKey, def, at);
  if (spot === null) return false;
  const kind = def.meta?.item;
  const gun = isGunKind(kind);
  /** The gun in hand, not one holstered: it turns in that hand as it is put down */
  const inHand = gun && w.e.gunOf(npcKey)?.key === def.key;
  /** A gun's barrel: as `at` says, else the way they face, turned to the spot */
  const lie = at?.lie ?? (gun ? Math.atan2(spot.y - npc.point.y, spot.x - npc.point.x) : undefined);
  /** Where it appears: a gun put down, by the right hand */
  const laid = gun && lie !== undefined && at === undefined ? byRightHand(w, npcKey, spot, def, lie) : spot;
  const { lie: _, ...meta } = def.meta ?? {};
  const put = { ...def, meta: lie === undefined ? meta : { ...meta, lie } } as Geomorph.DecorDef;
  /** As it will stand, keyed as it will be */
  const placed = getItemDefAt(w, put, laid);
  const putDown = () => {
    const index = had.items.indexOf(def);
    if (index === -1) return; // gone meanwhile
    had.items.splice(index, 1);
    if (had.hand === def.key) delete had.hand;
    w.decor.create(placed.key in w.decor.byKey ? getItemDefAt(w, put, laid) : placed);
    w.e.onCarriedChange(npcKey);
    const ammo = typeof def.meta?.ammo === "string" ? def.meta.ammo : undefined;
    w.events.next({ key: "item-handled", npcKey, kind: String(kind), taken: false, floor: spot.y3d === 0, ammo });
  };
  if (at !== undefined) return putDown(), true;
  w.e.handle(npcKey, async () => {
    if (inHand && lie !== undefined) w.guns?.place(npcKey, kind, laid, laid.y3d, lie);
    /** Its top, as it is taken from: so the arm goes out the same either way */
    const top = { ...spot, y3d: spot.y3d + (Number(def.meta?.h) || 0) };
    await w.e.reachFor(npc, "drop", top, putDown, inHand ? "right" : undefined);
  });
  return true;
}

/**
 * Where they could put that item down: on a `meta.surface` obstacle in reach, in their room, all of it fitting and squared
 * up to the edge. Else on the floor before them, unless sat or lain (`floorSpot`)
 */
export function getDropSpot(w: UseStateRef<WorldState>, npcKey: string, def: Geomorph.DecorDef): null | DropSpot {
  const [npc, room] = [w.n?.[npcKey], w.npc.npcToRoom.get(npcKey)];
  if (npc === undefined || room === undefined) return null;
  const items = itemsNear(w, npc.point);
  const onTop = surfaceSpot(w, npc, room, def, items);
  return onTop ?? (w.npc.npcToDoable[npcKey] == null ? floorSpot(w, npc, def, items) : null);
}

/** The spot on a `meta.surface` top in reach nearest where it is wanted, wholly on that top, on no other item */
function surfaceSpot(
  w: UseStateRef<WorldState>,
  npc: Npc,
  room: { gmId: number; roomId: number },
  def: Geomorph.DecorDef,
  items: Rect[],
): null | DropSpot {
  const { reach, surface, sitReach } = inventoryConfig;
  const [halfW, halfH] = halfSizeOf(w.sheets, def);
  const sat = npc.anim.pose === "sit";
  /** No further than it could be taken back from */
  const within = sat ? reach.seated : reach.raised;
  const [{ x: px, y: py }, ry] = [npc.point, npc.rotation.y];
  /** Them, or sat, where their hand comes down, further onto the table */
  const goal = sat ? { x: px - Math.sin(ry) * sitReach.at, y: py - Math.cos(ry) * sitReach.at } : npc.point;
  /** How far in from an edge is tried: sat, as far as that hand */
  const shallow = halfH + surface.margin;
  const deepest = shallow + (sat ? sitReach.at : 0);
  let [best, bestDist] = [null as null | DropSpot, Number.POSITIVE_INFINITY];
  for (const top of surfacesIn(w, room))
    for (const edge of top.edges) {
      const near = geomService.getClosestOnSeg(npc.point, edge.a, edge.b);
      if (near.dst > within) continue;
      const { along, inward } = edge;
      // slid along the edge, and in from it
      for (let deep = shallow; deep <= deepest; deep += 2 * surface.step)
        for (let by = -surface.span; by <= surface.span; by += surface.step) {
          const x = near.x + along.x * by + inward.x * deep;
          const y = near.y + along.y * by + inward.y * deep;
          const dist = Math.hypot(x - goal.x, y - goal.y);
          if (dist >= bestDist || Math.hypot(x - px, y - py) > within) continue;
          if (fitsOn(top, edge, x, y, halfW, halfH, items) === false) continue;
          // squared up to the edge, its image the right way up for whoever stands there: turned, never mirrored
          [best, bestDist] = [{ x, y, y3d: top.y3d, linear: [-along.x, -along.y, -inward.x, -inward.y] }, dist];
        }
    }
  return best;
}

/** Whether an item `halfW` by `halfH` at `x, y`, squared up to `edge`, is wholly on `top`'s level and on no other item */
function fitsOn(top: Surface, edge: SurfaceEdge, x: number, y: number, halfW: number, halfH: number, items: Rect[]) {
  const { along, inward } = edge;
  for (let i = 0; i < 4; i++) {
    const u = i & 1 ? halfW : -halfW;
    const v = i & 2 ? halfH : -halfH;
    tmpCorner.x = x + u * along.x + v * inward.x;
    tmpCorner.y = y + u * along.y + v * inward.y;
    if (onTopAt(top, tmpCorner) === false) return false;
  }
  /** Its bounds, less a little, as items may touch */
  const width = 2 * (Math.abs(halfW * along.x) + Math.abs(halfH * inward.x)) - 0.02;
  const height = 2 * (Math.abs(halfW * along.y) + Math.abs(halfH * inward.y)) - 0.02;
  return items.every((bounds) => bounds.intersectsCentered(x, y, width, height) === false);
}

/** The bounds of items on the map within `itemsWithin` of `p` */
function itemsNear(w: UseStateRef<WorldState>, p: Geom.VectJson): Rect[] {
  const near: Rect[] = [];
  for (const d of Object.values(w.decor.runtime.byKey))
    if (d.meta.item !== undefined && d.bounds.intersectsCentered(p.x, p.y, 2 * itemsWithin)) near.push(d.bounds);
  return near;
}

/**
 * The floor nearest ahead of them in their room, on the navmesh, clear of their body, other items and doorways: tried round them, then further.
 * A quad lies square to them, its image the right way up for them
 */
function floorSpot(w: UseStateRef<WorldState>, npc: Npc, def: Geomorph.DecorDef, items: Rect[]): null | DropSpot {
  const [halfW, halfH] = halfSizeOf(w.sheets, def);
  const near = Math.max(inventoryConfig.standOff, npc.agentRadius + halfH + floorGap);
  const { x: px, y: py } = npc.point;
  const room = w.npc.npcToRoom.get(npc.key)?.grKey;
  for (const dist of [near, near + floorStep])
    for (const turn of floorTurns) {
      const ry = npc.rotation.y + turn;
      const [nx, ny] = [-Math.sin(ry), -Math.cos(ry)];
      const spot = floorFits(w, room, items, px + nx * dist, py + ny * dist, [halfW, halfH], ry);
      if (spot === null) continue;
      if (inDoorway(w, npc.key, spot, [halfW, halfH], isGunKind(def.meta?.item) ? Math.atan2(ny, nx) : -ry) === false)
        return spot;
    }
  return null;
}

/**
 * The floor spot at `x, y` turned `ry`, if in `room` (so never taken through a wall), on the navmesh, and clear of `items`.
 * A quad lies square to `ry`, its image the right way up
 */
function floorFits(
  w: UseStateRef<WorldState>,
  room: undefined | Geomorph.GmRoomKey,
  items: Rect[],
  x: number,
  y: number,
  [halfW, halfH]: number[],
  ry: number,
): null | DropSpot {
  if (w.findRoomContaining({ x, y }, true)?.grKey !== room) return null;
  if (w.npc.getClosestPoly({ x, y }, 0.1).success !== true) return null;
  /** Away along `ry`, unit, and across */
  const [nx, ny] = [-Math.sin(ry), -Math.cos(ry)];
  const [tx, ty] = [ny, -nx];
  const corners = [-halfW, halfW].flatMap((u) =>
    [-halfH, halfH].map((v) => ({ x: x + u * tx + v * nx, y: y + u * ty + v * ny })),
  );
  if (items.some((bounds) => bounds.intersects(Rect.fromPoints(...corners).inset(0.01)))) return null;
  return { x, y, y3d: 0, linear: [-tx, -ty, -nx, -ny] };
}

/** The floor nearest `at` in their room, clear of other items and doorways, e.g. where a dead hand lets go. Square to them */
function getSpotNear(
  w: UseStateRef<WorldState>,
  npcKey: string,
  def: Geomorph.DecorDef,
  at: Geom.VectJson & { lie?: number },
): null | DropSpot {
  const [npc, room] = [w.n?.[npcKey], w.npc.npcToRoom.get(npcKey)?.grKey];
  if (npc === undefined || room === undefined) return null;
  const half = halfSizeOf(w.sheets, def);
  const items = itemsNear(w, at);
  for (const dist of nearSteps)
    for (const turn of dist === 0 ? [0] : floorTurns) {
      const [x, y] = [at.x + Math.cos(turn) * dist, at.y + Math.sin(turn) * dist];
      const spot = floorFits(w, room, items, x, y, half, npc.rotation.y);
      if (spot === null) continue;
      const lie = at.lie ?? Math.atan2(y - npc.point.y, x - npc.point.x); // as `dropItem` lays it
      if (inDoorway(w, npcKey, spot, half, isGunKind(def.meta?.item) ? lie : -npc.rotation.y) === false) return spot;
    }
  return null;
}

/**
 * Whether an item at `x, y` meets a doorway `npcKey` is near or lies across, so its door would close on it.
 * It is `halfW` either way along world angle `along`, a gun's barrel, and `halfH` across that
 */
function inDoorway(
  w: UseStateRef<WorldState>,
  npcKey: string,
  { x, y }: Geom.VectJson,
  [halfW, halfH]: number[],
  along: number,
) {
  const doors = w.e.npcToDoors[npcKey];
  const body = boxBody(x, y, -along, halfW, halfH, 0);
  return [...(doors?.nearby ?? []), ...(doors?.lying ?? [])].some((gdKey) => {
    const door = w.door.byKey[gdKey]; // none once gone in a map edit
    return door !== undefined && crossesDoorway(body, door, door.connector.baseRect.height / 2);
  });
}

/** A floor spot shifted `reachAside` to their right, by the hand putting `gun` down, if still in their room and no doorway */
function byRightHand(
  w: UseStateRef<WorldState>,
  npcKey: string,
  spot: DropSpot,
  gun: Geomorph.DecorDef,
  lie: number,
): DropSpot {
  const [npc, room] = [w.n?.[npcKey], w.npc.npcToRoom.get(npcKey)?.grKey];
  if (npc === undefined || spot.y3d !== 0) return spot;
  const [dx, dy] = [spot.x - npc.point.x, spot.y - npc.point.y];
  const by = inventoryConfig.reachAside / (Math.hypot(dx, dy) || 1);
  const at = { ...spot, x: spot.x - dy * by, y: spot.y + dx * by };
  return w.findRoomContaining(at, true)?.grKey === room && !inDoorway(w, npcKey, at, halfSizeOf(w.sheets, gun), lie)
    ? at
    : spot;
}

/** Metres from them other items are looked for: beyond what any spot tried could meet */
const itemsWithin = 2;

/** Metres from a point a spot near it is tried, outwards: far enough to leave a hull door's doorway */
const nearSteps = [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1, 1.25];

/** Ways round them a floor spot is tried, ahead first; metres clear of their body, and further out a second time */
const floorTurns = [0, 1, -1, 2, -2, 3, -3, 4].map((n) => (n * Math.PI) / 4);
const [floorGap, floorStep] = [0.05, 0.25];

/** A carried def as it would stand at the spot, under a key no decor has */
export function getItemDefAt(w: UseStateRef<WorldState>, def: Geomorph.DecorDef, at: DropSpot): Geomorph.DecorDef {
  const kind = String(def.meta?.item);
  let key = def.key;
  for (let i = 1; key in w.decor.byKey; i++) key = `${kind}-${i}`;
  if (def.type !== "quad") {
    return { ...def, key, x: at.x, y: at.y, y3d: at.y3d || undefined, transform: undefined } as Geomorph.DecorDef;
  }
  // a quad's transform starts at its image's corner
  const [halfW, halfH] = halfSizeOf(w.sheets, def);
  const [a, b, c, d] = at.linear ?? def.transform ?? [1, 0, 0, 1];
  const transform: Geom.SixTuple = [a, b, c, d, at.x - (a * halfW + c * halfH), at.y - (b * halfW + d * halfH)];
  return { ...def, key, transform, y3d: at.y3d + (def.meta?.h ?? decorCuboidHeight) }; // its top: stood on it
}

/** Half a quad's or point's width and height in metres, as its image has them: nought for anything else */
function halfSizeOf(sheets: WorldState["sheets"], def: Geomorph.DecorDef) {
  const entry = def.type === "quad" || def.type === "point" ? sheets.decor[def.img ?? ""] : undefined;
  const scale = (sguToWorldScale / 2) * (def.type === "point" ? (def.scale ?? 1) : 1);
  return [entry?.originalWidth ?? 0, entry?.originalHeight ?? 0].map((x) => x * scale);
}

const tmpCorner = { x: 0, y: 0 };

type Npc = NonNullable<WorldState["n"]>[string];

/** Where an item is put down: its middle, how high what it stands on is, and how a quad is turned */
export type DropSpot = Geom.VectJson & { y3d: number; linear?: [number, number, number, number] };
