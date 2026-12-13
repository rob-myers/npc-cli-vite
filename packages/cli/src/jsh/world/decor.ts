/**
 * Runtime decor from the shell — see `docs/decorator.md`. What is piped in says WHERE: picks or
 * points. The World persists what is made, and the **decor keys** toggle edits it
 */

type DecorType = Geomorph.DecorDef["type"];

type AddOpts = {
  type?: DecorType;
  key?: string;
  to?: JshCli.PointAnyFormat | JshCli.PointAnyFormat[];
  img?: string;
  /** Degrees, for a point */
  orient?: number;
  /** On its image's size, for a point */
  scale?: number;
  y3d?: number;
  /** For a circle, or a rect made about ONE point */
  radius?: number;
  width?: number;
  height?: number;
  /** Radians, for a rect */
  angle?: number;
  color?: string;
  meta?: Meta;
};

/**
 * Make decor where it is pointed at, by `to:` or by what is piped in — or `ls` or `rm` it.
 * ```sh
 * pick 3 | decor type:point img:switch   # one at each pick
 * pick 1 | decor                         # an abstract point
 * pick 2 | decor type:rect               # each PAIR of picks is a rect's opposite corners
 * pick 1 | decor type:rect width:2 height:1
 * pick 1 | decor type:circle radius:1.5
 * pick 1 | decor type:quad img:screen-0
 * decor to:[3,4.5] key:lamp meta:'{ label: "lamp" }'   # replacing any `lamp` there is
 * pick | decor key:shield- type:rect w:3 h:1          # piped to, `key` is a prefix: shield-0, shield-1, … replacing any there
 * decor ls
 * decor rm point-3 point-4
 * decor ls | map key | decor rm
 * ```
 */
export async function* decor(ct: JshCli.RunArg) {
  switch (ct.args[0]) {
    case "ls":
      return yield* Object.values(ct.w.decor.runtime.defByKey); // as the defs which made it
    case "rm":
      return await remove(ct, ct.args.slice(1));
    default:
      return yield* add(ct, ct.api.jsArg(ct.args, { h: "height", w: "width" }));
  }
}

/**
 * List, open or close portals — see `docs/portals.md`.
 * ```sh
 * portal                          # each portal's key, centre, how open, and who is in it
 * portal lost                     # who is in a shut portal's pocket: `act d-0 exit:portal-1`
 * portal open at:$( pick 1 )      # on the nearest wall, its key
 * pick 1 | portal open
 * portal close portal-0           # it shuts, then a runtime one is removed
 * act link portal-{0..2}           # each to every other: `act d-2 exit:portal-1` from portal-0
 * ```
 */
export async function* portal({ api, args, w }: JshCli.RunArg) {
  switch (args[0]) {
    case undefined: {
      const pocket = [...w.portals.pocket];
      return yield* [...w.portals.byKey.values()].map(({ key, centre, open, links }) => {
        const inside = pocket.filter(([, at]) => at === key).map(([npcKey]) => npcKey);
        return { key, centre, open, links, inside };
      });
    }
    case "lost":
      return yield* [...w.portals.pocket]
        .filter(([npcKey]) => w.portals.isLost(npcKey))
        .map(([npcKey, was]) => ({ npcKey, was }));
    case "open": {
      const opts = api.jsArg(args.slice(1)) as { at?: JshCli.PointAnyFormat };
      const at = opts.at ?? (api.isTtyAt(0) ? undefined : await api.read());
      if (!w.helper.isPointAnyFormat(at)) throw Error("expected at:{point} or a piped point");
      yield w.portals.make({ near: w.helper.parseGroundPoint(at) });
      return;
    }
    case "close":
      for (const key of args.slice(1)) void w.portals.close(key);
      return;
    default:
      throw Error(`expected open, close or lost: ${args[0]}`);
  }
}

async function* add({ api, w }: JshCli.RunArg, opts: AddOpts) {
  const type = opts.type ?? "point";
  const points: Geom.VectJson[] = [];

  if (opts.img !== undefined && !(opts.img in w.sheets.decor)) {
    throw Error(`img: expected one of ${Object.keys(w.sheets.decor).join(", ")}`);
  }

  // a rect with no size of its own takes two points, as opposite corners
  const perDecor = type === "rect" && opts.width === undefined && opts.height === undefined ? 2 : 1;

  /** Piped to, `key` is a prefix, counted up from `0` */
  const prefix = api.isTtyAt(0) ? undefined : opts.key;
  let [keyed, count] = [false, 0];
  function* place(point: unknown) {
    if (!w.helper.isPointAnyFormat(point)) throw Error(`expected point: ${JSON.stringify(point)}`);
    const { x, y } = w.helper.parseGroundPoint(point); // sans any pick meta
    points.push({ x, y });
    if (points.length < perDecor) return;
    // in place of whatever runtime decor has it. Unpiped the first takes `key`: the rest, the next free
    const named = prefix !== undefined ? `${prefix}${count++}` : keyed === false ? opts.key : undefined;
    if (named !== undefined && named in w.decor.byKey && !(named in w.decor.runtime.byKey)) {
      throw Error(`key: "${named}" is the map's own decor`);
    }
    const key = named ?? nextKey(w, type);
    keyed = true;
    w.decor.create(toDef(type, key, points.splice(0), opts));
    yield key;
  }

  const given = opts.to === undefined ? [] : isPoints(opts.to) ? opts.to : [opts.to];
  for (const point of given) yield* place(point);

  if (!api.isTtyAt(0)) {
    let datum: unknown;
    while ((datum = await api.read()) !== api.eof) yield* place(datum);
  }
  w.view.forceUpdate();
}

async function remove({ api, w }: JshCli.RunArg, keys: string[]) {
  if (!api.isTtyAt(0)) {
    let datum: unknown;
    // a key, or anything which names one e.g. a def, a pick on decor
    while ((datum = await api.read()) !== api.eof) {
      const key = typeof datum === "string" ? datum : ((datum as Meta)?.key ?? (datum as Meta)?.meta?.decorKey);
      if (typeof key === "string") keys.push(key);
    }
  }
  w.decor.remove(...keys.filter((key) => key in w.decor.runtime.byKey));
  w.view.forceUpdate();
}

function toDef(type: DecorType, key: string, [p, q]: Geom.VectJson[], opts: AddOpts): Geomorph.DecorDef {
  // else it could not be seen where it was put — bar a shield or portal, which draws itself
  const meta = { shown: !opts.meta?.shield && !opts.meta?.portal, ...opts.meta };
  switch (type) {
    case "point":
      return { type, key, x: p.x, y: p.y, img: opts.img, orient: opts.orient, scale: opts.scale, y3d: opts.y3d, meta };
    case "circle":
      return { type, key, center: p, radius: opts.radius ?? defaultRadius, meta };
    case "quad":
      // the transform's origin is the image's corner
      return {
        type,
        key,
        img: opts.img ?? defaultQuadImg,
        color: opts.color,
        y3d: opts.y3d,
        transform: [1, 0, 0, 1, p.x, p.y],
        meta,
      };
    case "rect": {
      if (q !== undefined) {
        // biome-ignore format: succinct
        return { type, key, x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(q.x - p.x), height: Math.abs(q.y - p.y), meta };
      }
      const [width, height] = [opts.width ?? opts.height ?? 1, opts.height ?? opts.width ?? 1];
      // a rect turns about its corner, so that goes where the turn leaves it: about the pick, as it is seen
      const [cos, sin] = [Math.cos(opts.angle ?? 0), Math.sin(opts.angle ?? 0)];
      const x = p.x - (width / 2) * cos + (height / 2) * sin;
      const y = p.y - (width / 2) * sin - (height / 2) * cos;
      return { type, key, x, y, width, height, angle: opts.angle, meta };
    }
  }
}

/** The first of `point-1`, `point-2`… not taken by any decor, static or runtime */
function nextKey(w: JshCli.WorldState, type: DecorType) {
  for (let i = 1; ; i++) if (!(`${type}-${i}` in w.decor.byKey)) return `${type}-${i}`;
}

function isPoints(x: unknown): x is JshCli.PointAnyFormat[] {
  return Array.isArray(x) && typeof x[0] !== "number";
}

const defaultRadius = 1;
const defaultQuadImg = "screen-0";
