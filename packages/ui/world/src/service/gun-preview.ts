import * as THREE from "three/webgpu";
import { createGunUniforms, type GunView, gunLook } from "./gun.shader";
import { type GunKind, gunBoxes, gunKinds } from "./gun-model";
import { createGunResources, gunNodes } from "./gun-model.shader";
import { alwaysShownSlot } from "./room-slots";

/** One preview: a kind lowered and raised, side by side, and whether its scope is fitted */
export type GunPreview = { kind: GunKind; scoped: boolean; canvas: HTMLCanvasElement };

/** Each kind lowered and raised, drawn by the World's renderer as the guns are, all at one scale; the rifle scoped too */
export async function renderGunPreviews(renderer: THREE.WebGPURenderer, view: GunView) {
  const { width, height, pxPerMetre, background } = gunPreview;
  const [pw, ph] = [Math.round(width * pxPerMetre), Math.round(height * pxPerMetre)];
  const target = new THREE.RenderTarget(pw, ph);
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const gun = createGunResources();
  Object.assign(gun.mat, gunNodes(gun, createGunUniforms(), view), { needsUpdate: true });
  const scene = new THREE.Scene().add(gun.mesh);
  scene.background = new THREE.Color(background);
  const camera = new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 0.1, 10);
  camera.position.copy(eye).multiplyScalar(3);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const beam = new THREE.Color(gunLook.color);
  const before = renderer.getRenderTarget();
  const out: GunPreview[] = [];
  try {
    // one at a time: they share the target
    for (const { kind, scoped } of [
      ...gunKinds.map((kind) => ({ kind, scoped: false })),
      { kind: "rifle" as const, scoped: true },
    ]) {
      [-1, 1].forEach((side, i) => {
        // its boxes' middle at its half's middle, `+x` up and `-y` towards the viewer's right
        const mid = middleOf(kind);
        const at = right
          .clone()
          .multiplyScalar((side * width) / 4)
          .sub(new THREE.Vector3(-mid[1], mid[0], mid[2]));
        const armed = i === 1 ? 1 : -1; // `w > 0` says armed
        gun.gunData.set([at.x, at.y, at.z, 1], 4 * i);
        gun.quatData.set([0, 0, Math.SQRT1_2 * armed, Math.SQRT1_2 * armed], 4 * i);
        gun.roomData.set([alwaysShownSlot, 0, gunKinds.indexOf(kind), scoped ? 1 : 0], 4 * i);
        gun.tintData.set([beam.r, beam.g, beam.b, 0], 4 * i);
      });
      for (const attr of gun.attrs) attr.needsUpdate = true;
      (gun.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = 2;
      renderer.setRenderTarget(target);
      await renderer.renderAsync(scene, camera);
      const pixels = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, pw, ph)) as Uint8Array;
      // each row padded to WebGPU's 256-byte alignment
      const [rowBytes, image] = [Math.ceil((pw * 4) / 256) * 256, new ImageData(pw, ph)];
      for (let row = 0; row < ph; row++)
        image.data.set(pixels.subarray(row * rowBytes, row * rowBytes + pw * 4), row * pw * 4);
      const canvas = Object.assign(document.createElement("canvas"), { width: pw, height: ph });
      canvas.getContext("2d")?.putImageData(image, 0, 0);
      out.push({ kind, scoped, canvas });
    }
    return out;
  } finally {
    renderer.setRenderTarget(before);
    target.dispose();
    gun.mesh.geometry.dispose();
    gun.mat.dispose();
  }
}

/** The middle of a kind's boxes, in the forearm's frame */
function middleOf(kind: GunKind) {
  const boxes = gunBoxes[kind];
  return [0, 1, 2].map((i) => (Math.min(...boxes.map((b) => b.min[i])) + Math.max(...boxes.map((b) => b.max[i]))) / 2);
}

/** Metres across and up each preview shows, its pixels per metre, and what is behind */
const gunPreview = { width: 1.25, height: 0.42, pxPerMetre: 640, background: "#1e293b" } as const;

/** Towards the eye: turned from side-on towards the muzzle, and looking down, as the hud's icons are */
const eye = new THREE.Vector3(Math.sin(0.66) * Math.cos(0.49), Math.sin(0.49), Math.cos(0.66) * Math.cos(0.49));
