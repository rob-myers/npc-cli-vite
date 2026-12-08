import type * as Three from "three";

/** What `npc-preview` reads of Blockbench's globals, typed here rather than declared globally */
export type BlockbenchGlobals = {
  Blockbench: {
    on(event: string, cb: () => void): void;
    removeListener(event: string, cb: () => void): void;
    showQuickMessage(message: string): void;
  };
  Cube: { all: BbCube[] };
  Group: { all: BbGroup[] };
  Image: new () => { src: string; decode(): Promise<void> };
  Panel: new (id: string, options: Record<string, unknown>) => { delete(): void };
  Plugin: { register(id: string, options: Record<string, unknown>): void };
  Project: null | { save_path: string };
  Texture: { all: { uuid: string; getMaterial(): Three.ShaderMaterial }[] };
  THREE: typeof Three;
  localStorage: { getItem(key: string): null | string; setItem(key: string, value: string): void };
};

export type BbGroup = {
  name: string;
  origin: [number, number, number];
  parent: BbGroup | "root";
  mesh?: Three.Object3D;
};

export type BbCube = {
  uuid: string;
  parent: BbGroup | "root";
  origin: [number, number, number];
  faces: Record<string, { texture?: false | null | string }>;
  mesh?: Three.Mesh<Three.BufferGeometry, Three.Material>;
};
