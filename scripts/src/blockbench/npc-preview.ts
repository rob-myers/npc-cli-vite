/**
 * Blockbench plugin: shows `current.bbmodel`'s rigs in an npc's skin and body shape. Draws only: nothing is saved or exported.
 * Built by `gen-blockbench-plugin` into `scripts/blockbench/npc-preview.js`. See `docs/blockbench.md`.
 */
import {
  bodyShapeOf,
  fullBodyShape,
  isPlainShape,
  type JointShifts,
  shapePositions,
} from "@npc-cli/ui__world/body-shape";
import type { BbCube, BbGroup, BlockbenchGlobals } from "./blockbench";

const bb = globalThis as unknown as BlockbenchGlobals;
/** Blockbench lends a plugin `require` in its scope, not as a global. A direct eval reaches it, past the bundler */
// biome-ignore lint/security/noGlobalEval: the loader's own `require`
const nodeRequire = eval("require") as NodeJS.Require;
const fs = nodeRequire("node:fs") as typeof import("node:fs");
const path = nodeRequire("node:path") as typeof import("node:path");

const state = {
  /** What the panel shows: its lists and choices */
  view: {
    /** Skin key per rig: `""` keeps the project's texture */
    chosen: { attacker: "", victim: "" } as Record<Rig, string>,
    /** Whether each rig is drawn */
    visible: { attacker: true, victim: true } as Record<Rig, boolean>,
    keys: [] as string[],
    rigs: [
      { key: "attacker", label: "Attacker" },
      { key: "victim", label: "Victim" },
    ] as { key: Rig; label: string }[],
    /** Whether each rig's chosen skin is still loading */
    loading: { attacker: false, victim: false } as Record<Rig, boolean>,
  },
  /** Skin entries by key */
  manifest: {} as Record<string, { filename: string; meta: Record<string, unknown> }>,
  /** The material each rig shows */
  materials: {} as Partial<Record<Rig, import("three").ShaderMaterial>>,
  /** Each cube's positions as modelled, and what was last written over them */
  shaped: new Map<string, Shaped>(),
  /** Each rig's bones moved by its stoop, as the World moves them (`shiftJoints`) */
  shifts: { attacker: {}, victim: {} } as Record<Rig, JointShifts>,
  /** Each group's own position, and what was last written over it */
  moved: new Map<BbGroup, { own: import("three").Vector3; wrote: import("three").Vector3 }>(),
  /** Each skin's texture once loaded, `null` if it failed, shown as the project's own */
  textures: new Map<string, null | import("three").Texture>(),
  /** Each texture loading, by skin key */
  loading: new Map<string, Promise<void>>(),
  /** The skin each rig shows, kept whilst a newly chosen one loads */
  shown: { attacker: "", victim: "" } as Record<Rig, string>,
};
let panel: null | { delete(): void } = null;
let timer = 0;

/** Shows `key` on `rig`, kept for the next time Blockbench opens */
function choose(rig: Rig, key: string) {
  state.view.chosen[rig] = key;
  save();
}

/** Draws `rig` or not, kept for the next time Blockbench opens */
function show(rig: Rig, visible: boolean) {
  state.view.visible[rig] = visible;
  save();
}

function save() {
  const { chosen, visible } = state.view;
  bb.localStorage.setItem(storageKey, JSON.stringify({ chosen, visible }));
  sync();
}

/** Puts each rig's texture, shape, scale and visibility back as chosen. Cheap when nothing changed */
function sync() {
  for (const [rig, name] of Object.entries(rigGroups) as [Rig, string][]) {
    const group = bb.Group.all.find((g) => g.name === name);
    if (group?.mesh == null) continue;
    const chosen = state.view.chosen[rig];
    if (!isReady(chosen)) void requestTexture(chosen);
    const key = isReady(chosen) ? chosen : state.shown[rig];
    state.view.loading[rig] = key !== chosen;
    state.shown[rig] = key;
    const meta = state.manifest[key]?.meta ?? {};
    group.mesh.visible = state.view.visible[rig];
    const width = Math.min(1, num(meta.scale));
    const height = width * num(meta.height);
    if (group.mesh.scale.x !== width || group.mesh.scale.y !== height) group.mesh.scale.set(width, height, width);
    const cubes = bb.Cube.all.filter((cube) => cube.mesh != null && within(cube, group));
    const groups = bb.Group.all.filter((g) => g.mesh != null && within(g, group));
    const material = materialFor(rig, key);
    for (const cube of cubes) {
      const target = material ?? ownMaterial(cube);
      if (target !== null && cube.mesh?.material !== target) (cube.mesh as { material: unknown }).material = target;
    }
    shapeRig(rig, cubes, groups, meta);
    shiftGroups(groups, state.shifts[rig]);
  }
}

/** Moves each group by its rig's stoop, from where Blockbench last put it */
function shiftGroups(groups: BbGroup[], shifts: JointShifts) {
  for (const group of groups) {
    const { position } = group.mesh as import("three").Object3D;
    const by = shifts[jointOf(group)];
    let rec = state.moved.get(group);
    if (rec === undefined && by === undefined) continue;
    if (rec === undefined || !position.equals(rec.wrote)) {
      rec = { own: position.clone(), wrote: position.clone() };
      state.moved.set(group, rec);
    }
    const [x, y, z] = by ?? [0, 0, 0];
    rec.wrote.copy(position.set(rec.own.x + x, rec.own.y + y, rec.own.z + z));
  }
}

/** Shapes `rig`'s `cubes` as `meta`'s body shape, as the World shapes its glTF (`setBodyShape`) */
function shapeRig(rig: Rig, cubes: BbCube[], groups: BbGroup[], meta: Record<string, unknown>) {
  const full = fullBodyShape(bodyShapeOf(meta));
  const key = Object.values(full).join(" ");
  let stale = false;
  const recs = cubes.flatMap((cube) => {
    const attr = cube.mesh?.geometry.getAttribute("position") as import("three").BufferAttribute | undefined;
    if (attr === undefined) return [];
    let rec = state.shaped.get(cube.uuid);
    if (rec === undefined || rec.attr !== attr || !same(attr.array as Float32Array, rec.wrote)) {
      // new, or rebuilt by Blockbench: its positions are as modelled
      const bind = (attr.array as Float32Array).slice();
      rec = { attr, bind, wrote: bind, key: "", cube };
      state.shaped.set(cube.uuid, rec);
    }
    if (rec.key !== key) stale = true;
    return [rec];
  });
  if (!stale) return;
  /** The rig's bind pose: each vertex in the model's frame, and its bone */
  const from = new Float32Array(recs.reduce((sum, r) => sum + r.bind.length, 0));
  const joints: string[] = [];
  let at = 0;
  for (const { bind, cube } of recs) {
    for (let i = 0; i < bind.length; i++) from[at + i] = bind[i] + cube.origin[i % 3];
    const joint = cube.parent === "root" ? "" : jointOf(cube.parent);
    for (let i = 0; i < bind.length / 3; i++) joints.push(joint);
    at += bind.length;
  }
  const jointAt = Object.fromEntries(groups.map((g) => [jointOf(g), g.origin]));
  const { positions: out, shifts } = isPlainShape(full)
    ? { positions: from, shifts: {} }
    : shapePositions(from, joints, full, jointAt);
  state.shifts[rig] = shifts;
  at = 0;
  for (const rec of recs) {
    const array = rec.attr.array as Float32Array;
    for (let i = 0; i < array.length; i++) array[i] = out[at + i] - rec.cube.origin[i % 3];
    at += array.length;
    rec.attr.needsUpdate = true;
    rec.cube.mesh?.geometry.computeBoundingSphere();
    rec.wrote = array.slice();
    rec.key = key;
  }
}

/** The material of the project's own texture on `cube` */
function ownMaterial(cube: BbCube) {
  const uuid = Object.values(cube.faces).find((face) => face.texture)?.texture;
  return bb.Texture.all.find((t) => t.uuid === uuid)?.getMaterial() ?? null;
}

/** The material showing `key` on `rig`, else `null` for the project's own */
function materialFor(rig: Rig, key: string) {
  const texture = state.textures.get(key);
  if (texture == null) return null;
  let material = state.materials[rig];
  if (material === undefined) {
    const own = bb.Cube.all.map(ownMaterial).find((m) => m !== null);
    if (own === undefined) return null;
    material = own.clone();
    state.materials[rig] = material;
  }
  if (material.uniforms.map.value !== texture) material.uniforms.map.value = texture;
  return material;
}

/** Whether `key` can be shown at once: the project's own texture, or a skin loaded */
function isReady(key: string) {
  return key === "" || state.manifest[key] === undefined || state.textures.has(key);
}

/** Loads the skin `key` once, then shows whatever is chosen */
function requestTexture(key: string) {
  if (isReady(key)) return Promise.resolve();
  let loading = state.loading.get(key);
  if (loading === undefined) {
    loading = loadTexture(key)
      .catch((e) => {
        state.textures.set(key, null);
        console.error(`[npc-preview] ${key}`, e);
      })
      .finally(() => {
        state.loading.delete(key);
        sync();
      });
    state.loading.set(key, loading);
  }
  return loading;
}

/** Loads every skin in turn, so a choice shows at once */
async function preloadTextures(keys: string[]) {
  for (const key of keys) await requestTexture(key);
}

/** The skin `key` at 256px: its svg, else its png scaled up */
async function loadTexture(key: string) {
  const dir = skinDir();
  const svg = path.join(dir, `${key}.svg`);
  const [file, type] = fs.existsSync(svg) ? [svg, "svg+xml"] : [path.join(dir, state.manifest[key].filename), "png"];
  const image = new bb.Image();
  image.src = `data:image/${type};base64,${fs.readFileSync(file).toString("base64")}`;
  await image.decode();
  const canvas = new OffscreenCanvas(256, 256);
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw Error("no 2d context");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, 256, 256);
  cutAlpha(ctx);
  const { CanvasTexture, NearestFilter } = bb.THREE;
  state.textures.set(
    key,
    Object.assign(new CanvasTexture(canvas), { magFilter: NearestFilter, minFilter: NearestFilter }),
  );
}

/** Each pixel opaque or clear, as the World's npc material cuts it at 0.9 alpha. Keep in step with its `alphaTestNode` */
function cutAlpha(ctx: OffscreenCanvasRenderingContext2D) {
  const image = ctx.getImageData(0, 0, 256, 256);
  const { data } = image;
  for (let i = 3; i < data.length; i += 4) data[i] = data[i] < 0.9 * 255 ? 0 : 255;
  ctx.putImageData(image, 0, 0);
}

/** The skin list, SCPs first, read again whenever a project opens */
function readManifest() {
  if (bb.Project == null) return;
  try {
    const { byKey } = JSON.parse(fs.readFileSync(path.join(skinDir(), "manifest.json"), "utf8"));
    const keys = Object.keys(byKey).sort(
      (a, b) => Number(!a.startsWith("scp-")) - Number(!b.startsWith("scp-")) || a.localeCompare(b),
    );
    state.manifest = byKey;
    for (const [k, texture] of state.textures) if (texture === null) state.textures.delete(k); // a refresh retries them
    state.view.keys.splice(0, Infinity, ...keys);
    sync();
    void preloadTextures(keys);
  } catch {
    bb.Blockbench.showQuickMessage("NPC Preview: no skin manifest beside the project");
  }
}

/** The choices kept from last time */
function readSaved(): { chosen?: Partial<Record<Rig, string>>; visible?: Partial<Record<Rig, boolean>> } {
  try {
    return JSON.parse(bb.localStorage.getItem(storageKey) ?? "{}");
  } catch {
    return {};
  }
}

/** `packages/media/src/skin`, beside the project's `blockbench/current` */
function skinDir() {
  return path.resolve(path.dirname(bb.Project?.save_path ?? ""), "../../skin");
}

function within(node: BbCube | BbGroup, group: BbGroup) {
  for (let p = node.parent; p !== "root"; p = p.parent) if (p === group) return true;
  return false;
}

/** The World's bone name for `group`, either rig's */
function jointOf(group: BbGroup) {
  return group.name.replace(/^victim_/, "");
}

function same(a: Float32Array, b: Float32Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Adds or removes every listener */
function listen(on: boolean) {
  for (const e of syncEvents) bb.Blockbench[on ? "on" : "removeListener"](e, sync);
  for (const e of projectEvents) bb.Blockbench[on ? "on" : "removeListener"](e, readManifest);
}

function num(value: unknown) {
  return typeof value === "number" ? value : 1;
}

type Rig = "attacker" | "victim";

type Shaped = {
  attr: import("three").BufferAttribute;
  bind: Float32Array;
  cube: BbCube;
  /** The body shape last written, as `Object.values(full).join(" ")` */
  key: string;
  wrote: Float32Array;
};

/** Each rig's top group */
const rigGroups: Record<Rig, string> = { attacker: "root", victim: "victim" };

/** Changes after which Blockbench may have rebuilt a cube's material or geometry, or a group's transform */
const syncEvents = [
  "display_animation_frame",
  "finished_edit",
  "load_undo_save",
  "redo",
  "select_mode",
  "undo",
  "update_selection",
];

/** A project opened or switched to, whose skins may lie elsewhere */
const projectEvents = ["load_project", "select_project"];

const storageKey = "npc-preview";

/** Last, since `onload` runs at once and reads the constants above */
bb.Plugin.register("npc-preview", {
  title: "NPC Preview",
  author: "npc-cli",
  icon: "face",
  description: "Preview npc skins and body shapes on the attacker and victim rigs",
  version: "0.2.0",
  variant: "desktop",
  onload() {
    const saved = readSaved();
    Object.assign(state.view.chosen, saved.chosen);
    Object.assign(state.view.visible, saved.visible);
    readManifest();
    panel = new bb.Panel("npc_preview", {
      name: "NPC Preview",
      icon: "face",
      default_side: "right",
      default_position: { slot: "right_bar" },
      component: {
        data: () => state.view,
        methods: {
          choose,
          show,
          refresh: readManifest,
          /** With the victim hidden, the attacker's skin is the only one, and the victim's row is off */
          label: (r: { key: Rig; label: string }) =>
            r.key === "attacker" && !state.view.visible.victim ? "Skin" : r.label,
          off: (rig: Rig) => rig === "victim" && !state.view.visible.victim,
        },
        // the spinner's arc is turned by SMIL, so the panel needs no stylesheet
        template: `
          <div style="padding: 8px; display: grid; gap: 6px; grid-template-columns: auto 1fr 14px; align-items: center">
            <template v-for="r in rigs">
              <label v-if="r.key === 'victim'" :style="{ opacity: off(r.key) ? 0.5 : 1, cursor: 'pointer' }" :title="visible.victim ? 'Hide the victim' : 'Show the victim'" @click="show('victim', !visible.victim)">{{ label(r) }}</label>
              <label v-else>{{ label(r) }}</label>
              <select :value="chosen[r.key]" :disabled="off(r.key)" @change="choose(r.key, $event.target.value)">
                <option value="">base</option>
                <option v-for="key in keys" :value="key">{{ key }}</option>
              </select>
              <svg v-if="loading[r.key]" width="14" height="14" viewBox="0 0 24 24" style="display: block">
                <path d="M12 3a9 9 0 1 0 9 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
                  <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite" />
                </path>
              </svg>
              <span v-else></span>
            </template>
            <span></span>
            <button @click="refresh()">Refresh skins</button>
          </div>`,
      },
    });
    listen(true);
    timer = setInterval(sync, 500) as unknown as number; // a material rebuilt by none of those events
    sync();
  },
  onunload() {
    clearInterval(timer);
    listen(false);
    panel?.delete();
    Object.assign(state.view.chosen, { attacker: "", victim: "" });
    Object.assign(state.view.visible, { attacker: true, victim: true });
    sync();
  },
});
