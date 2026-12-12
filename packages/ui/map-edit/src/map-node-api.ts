import type { StarshipSymbolImageKey } from "@npc-cli/media/starship-symbol";
import { precision } from "@npc-cli/ui__world/const.env";
import { ExhaustiveError } from "@npc-cli/util/exhaustive-error";
import { Mat, Rect, Vect } from "@npc-cli/util/geom";
import { jsonParser } from "@npc-cli/util/json-parser";
import { keys, toPrecision, tryLocalStorageGet, tryLocalStorageGetParsed, warn } from "@npc-cli/util/legacy/generic";
import {
  type BaseMapNode,
  type BaseRect,
  type GroupMapNode,
  type MapEditFileSpecifier,
  MapEditFileSpecifierSchema,
  type MapEditSavedFile,
  MapEditSavedFileSchema,
  type MapNode,
  type MapNodeType,
  type Transform,
  type TransformableMapNode,
  type UiIdToCurrentFileSpecifer,
} from "./editor.schema.ts";

//#region constants

const defaultBaseRect: BaseRect = { width: 60, height: 60 };
const defaultPoint = new Vect();
const idTransform: Transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

const mockBaseNode: BaseMapNode = {
  id: "mock-id",
  name: "New Node",
  locked: false,
  visible: true,
  transform: { ...idTransform },
};

export const templateNodeByKey = {
  group: { ...mockBaseNode, type: "group", expanded: true, children: [] as MapNode[] },
  image: {
    ...mockBaseNode,
    type: "image",
    srcType: "symbol" as const,
    srcKey: null,
    baseRect: defaultBaseRect,
    offset: defaultPoint,
    cssTransform: "matrix(1, 0, 0, 1, 0, 0)",
  },
  rect: {
    ...mockBaseNode,
    type: "rect",
    baseRect: defaultBaseRect,
    cssTransform: "translate(0px, 0px) scale(1)",
  },
  symbol: {
    ...mockBaseNode,
    type: "symbol",
    srcKey: null,
    baseRect: defaultBaseRect,
    offset: defaultPoint,
    cssTransform: "matrix(1, 0, 0, 1, 0, 0)",
  },
  path: {
    ...mockBaseNode,
    type: "path",
    d: "",
    baseRect: defaultBaseRect,
    cssTransform: "matrix(1, 0, 0, 1, 0, 0)",
  },
} satisfies Record<MapNodeType, MapNode>;

export const mapNodeTypes = keys({
  group: true,
  image: true,
  path: true,
  rect: true,
  symbol: true,
} satisfies Record<MapNodeType, true>);

export const baseSvgSize = 600;

export const labelledImageOffsetValue = {
  centerExtra003: -0.3,
  centerXConsole051: 1.3,
  centerXConsole033: 1.6,
  centerYConsole033: -1.1,
  centerYConsole051: -0.5,
  centerYStateRoom012: 2,
  centerXExtra004: -3,
  centerXFuel010: -3.8,
  centerYFuel010: -3.9,
  centerYCouchChairs006: 2.5,
  eastAlignBed004: -3.7,
  eastAlignTable004: -4.4,
  halfLineWidth: -0.7,
  northAlignTable004: -14.4,
  foo: -4,
  zero: 0,
} as const;

export const imageOffsetValues = Object.values(labelledImageOffsetValue)
  .flatMap((x) => (x === 0 ? 0 : [Math.abs(x), -Math.abs(x)]))
  .sort();

export const ALLOWED_MAP_EDIT_FOLDERS = ["symbol", "map"] as const;

export const LOCAL_STORAGE_PREFIX = "map-edit:";
export const LOCAL_STORAGE_UI_ID_TO_FILE_SPECIFIER = "map-edit-to-current-file";

export const defaultSymbolKey: StarshipSymbolImageKey = "stateroom--012";

export const devMessageFromServer = {
  currentGltfChanged: "current-gltf-changed",
  recomputedPathManifest: "map-edit:recompute-path-manifest",
  decorSheetsRebuilt: "decor-sheets-rebuilt",
  /** An npc effect's drawing changed, e.g. `public/fx/nerves.svg`, so its map bakes again */
  fxSvgsChanged: "fx-svgs-changed",
  skinSheetsRebuilding: "skin-sheets-rebuilding",
  skinSheetsRebuilt: "skin-sheets-rebuilt",
  skinSvgsChanged: "skin-svgs-changed",
  /** A saved file's thumbnail, drawn after the save responds */
  thumbnailSaved: "map-edit:thumbnail-saved",
} as const;

//#endregion

//#region node apis

/** Find node and its parent */
export function findNodeById(
  /** Either top-level nodes or `group.childrem` */
  parentArray: MapNode[],
  id: string,
  parent: GroupMapNode | null = null,
): [node: MapNode | null, parent: null | GroupMapNode] {
  for (const child of parentArray) {
    if (child.id === id) {
      return [child, parent];
    }
    if (child.type === "group") {
      const result = findNodeById(child.children, id, child);
      if (result[0] !== null) return result;
    }
  }
  return [null, null];
}

/** The node and its folders, top-level first, else `[]` */
export function findNodePath(parentArray: MapNode[], id: string): MapNode[] {
  for (const child of parentArray) {
    if (child.id === id) return [child];
    if (child.type === "group") {
      const path = findNodePath(child.children, id);
      if (path.length > 0) return [child, ...path];
    }
  }
  return [];
}

export function findNodeByIdWithDepth(
  parentArray: MapNode[],
  id: string,
  parent: GroupMapNode | null = null,
  depth = 0,
): { node: MapNode; parent: null | GroupMapNode; depth: number } | null {
  for (const child of parentArray) {
    if (child.id === id) return { node: child, parent, depth };
    if (child.type === "group") {
      const result = findNodeByIdWithDepth(child.children, id, child, depth + 1);
      if (result) return result;
    }
  }
  return null;
}

export function getRecursiveNodes(nodes: MapNode[]): Set<MapNode> {
  const recursiveNodes = new Set<MapNode>();
  traverseNodesSync(nodes, (node) => void recursiveNodes.add(node));
  return recursiveNodes;
}

/**
 * Compute the world-space bounds of rect/path/image/symbol nodes.
 */
export function getNodeBounds(...nodes: MapNode[]): Geom.RectJson {
  if (nodes.length === 0) return { x: 0, y: 0, width: 0, height: 0 };

  const node = nodes.length === 1 ? nodes[0] : ({ type: "group", children: nodes } as GroupMapNode);

  switch (node.type) {
    case "group": {
      return Rect.fromRects(...node.children.map((child) => getNodeBounds(child))).json;
    }
    case "rect": {
      return {
        x: node.transform.e,
        y: node.transform.f,
        // (a,0,0,d,e,f) since rotation not allowed
        width: node.baseRect.width * node.transform.a,
        height: node.baseRect.height * node.transform.d,
      };
    }
    case "path":
    case "image":
    case "symbol": {
      // `node.cssTransform` takes `node.offset` into account
      const { a, b, c, d, e, f } = new DOMMatrix(node.cssTransform);
      const m = new Mat([a, b, c, d, e, f]);
      const baseRect = new Rect(0, 0, node.baseRect.width, node.baseRect.height);
      return baseRect.applyMatrix(m).json;
    }
    default:
      throw new ExhaustiveError(node);
  }
}

export function insertNodeAt(srcNode: MapNode, dstArray: MapNode[], dstChildId: string, edge: "top" | "bottom"): void {
  const index = dstArray.findIndex((n) => n.id === dstChildId);
  if (index === -1) throw Error(`Expected id ${dstChildId} in ${JSON.stringify(dstArray)}`);
  const idx = edge === "top" ? index : index + 1;
  dstArray.splice(idx, 0, srcNode);
}

export function isNodeReflectable(node: MapNode | null): node is TransformableMapNode {
  return node !== null && (node.type === "symbol" || node.type === "image" || node.type === "path");
}

export function isNodeTransformable(node: MapNode | null): node is TransformableMapNode {
  return node !== null && node.type !== "group";
}

const namePreservesRegexes = ["wall", "door", "obstacle", "decor"].map((type) => new RegExp(`^${type}(\\s|$)`));

export function shouldUseOriginalName(node: MapNode): boolean {
  return node.type === "symbol" || node.type === "path" || namePreservesRegexes.some((re) => re.test(node.name));
}

export function mapNodes(list: MapNode[], id: string, fn: (el: MapNode) => MapNode): MapNode[] {
  return list.map((item) => {
    if (item.id === id) return fn(item);
    if (item.type === "group") return { ...item, children: mapNodes(item.children, id, fn) };
    return item;
  });
}

export function computeNodeCssTransform(node: TransformableMapNode): string {
  switch (node.type) {
    case "rect":
      return computeRectCssTransform(node);
    case "path":
      return computePathCssTransform(node);
    case "image":
    case "symbol":
      return computeImageOrSymbolCssTransform(node);
    default:
      throw new ExhaustiveError(node);
  }
}

/**
 * Compute CSS transform string for an image or symbol node.
 */
function computeImageOrSymbolCssTransform(node: Extract<MapNode, { type: "image" | "symbol" }>): string {
  const { transform, offset } = node;
  return `matrix(${transform.a}, ${transform.b}, ${transform.c}, ${transform.d}, ${toPrecision(transform.e + offset.x, precision)}, ${toPrecision(transform.f + offset.y, precision)})`;
}

function computePathCssTransform(node: Extract<MapNode, { type: "path" }>): string {
  const { transform } = node;
  return `matrix(${transform.a}, ${transform.b}, ${transform.c}, ${transform.d}, ${transform.e}, ${transform.f})`;
}

function computeRectCssTransform(node: Extract<MapNode, { type: "rect" }>): string {
  return `matrix(1, 0, 0, 1, ${node.transform.e}, ${node.transform.f})`;
}

/** Returns index of child before it was removed */
export function removeNodeFromParent(parentArray: MapNode[], childId: string) {
  const index = parentArray.findIndex((n) => n.id === childId);
  if (index === -1) throw Error(`Expected id ${childId} in ${JSON.stringify(parentArray)}`);
  parentArray.splice(index, 1);
  return index;
}

export function filterNodes<T extends MapNode = MapNode>(list: MapNode[], test: (el: MapNode) => el is T): T[] {
  const output = [] as T[];
  for (const item of list) {
    if (test(item)) output.push(item);
    if (item.type === "group") output.push(...filterNodes(item.children, test));
  }
  return output;
}

export function traverseNodesSync(list: MapNode[], act: (el: MapNode) => void) {
  for (const item of list) {
    act(item);
    if (item.type === "group") traverseNodesSync(item.children, act);
  }
}

export async function traverseNodesAsync(list: MapNode[], act: (el: MapNode) => Promise<void>) {
  for (const item of list) {
    await act(item);
    if (item.type === "group") await traverseNodesAsync(item.children, act);
  }
}

export function isSavableFileType(type: string): type is MapEditSavedFile["type"] {
  return ALLOWED_MAP_EDIT_FOLDERS.includes(type as MapEditSavedFile["type"]);
}

export function getFileSpecifierLocalStorageKey(file: MapEditFileSpecifier) {
  return `${LOCAL_STORAGE_PREFIX}${file.type}:${file.filename}`;
}

export function tryDecodeFileSpecifierLocalStorageKey(localStorageKey: string): MapEditFileSpecifier | null {
  const [, type, filename] = localStorageKey.split(/[:]/);
  const result = MapEditFileSpecifierSchema.safeParse({ type, filename, key: filename?.replace(/\.json$/, "") });
  return result.data ?? null;
}

export function getLocalStorageFileSpecs(): MapEditFileSpecifier[] {
  const fileSpecs: MapEditFileSpecifier[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(LOCAL_STORAGE_PREFIX)) {
      const fileSpec = tryDecodeFileSpecifierLocalStorageKey(key);
      if (fileSpec) fileSpecs.push(fileSpec);
      else warn(`Invalid localStorage key "${key}" found for MapEdit - skipping`);
    }
  }
  return fileSpecs.sort((a, b) => a.filename.localeCompare(b.filename));
}

/**
 * Provides "output types" e.g. using `Rect` classes,
 * as opposed to their serialization i.e. "input types".
 */
export function getLocalStorageDrafts(): MapEditSavedFile[] {
  const draftFileSpecs = getLocalStorageFileSpecs();
  const output = [] as MapEditSavedFile[];

  for (const fileSpec of draftFileSpecs) {
    const raw = tryLocalStorageGet(getFileSpecifierLocalStorageKey(fileSpec));
    const parsed = jsonParser.pipe(MapEditSavedFileSchema).safeParse(raw);
    if (!parsed.success) {
      warn(`${fileSpec.filename}" skipped invalid localStorage draft`);
      continue;
    }
    output.push(parsed.data);
  }
  return output;
}

export function clearLocalStorage() {
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(LOCAL_STORAGE_PREFIX)) {
      keysToRemove.push(key);
    }
  }
  keysToRemove.forEach((key) => localStorage.removeItem(key));
  localStorage.removeItem(LOCAL_STORAGE_UI_ID_TO_FILE_SPECIFIER);
}

export function areFileSpecifiersEqual(a: MapEditFileSpecifier, b: MapEditFileSpecifier): boolean {
  return a.type === b.type && a.filename === b.filename;
}

export function extendCurrentFileSpecifierMapping(
  uiId: string,
  fileSpecifier: MapEditFileSpecifier,
): UiIdToCurrentFileSpecifer {
  return {
    ...tryLocalStorageGetParsed<UiIdToCurrentFileSpecifer>(LOCAL_STORAGE_UI_ID_TO_FILE_SPECIFIER),
    [uiId]: fileSpecifier,
  };
}

/**
 * ⚠️ Used to fix saved files as we migrate schemas.
 * ⚠️ "Blank drafts" can be fixed by clearing localStorage and re-opening the file.
 *
 * - 1. Added `key` field which is derived from `filename`.
 *
 */
export function migrateMapEditSavedFile(savedFile: MapEditSavedFile): MapEditSavedFile {
  return savedFile;
}

//#endregion
