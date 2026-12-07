import currentGlb from "./blockbench/current/current.glb?url";
import currentGltf from "./blockbench/current/current.gltf?url";
import currentLazyGlb from "./blockbench/current/current-lazy.glb?url";

export {
  isAttackClip,
  isLazyClip,
  isScpClipPrefix,
  rootBone,
  victimBoneOf,
  victimClipOf,
  victimRootBone,
} from "./clips";

export const url = {
  /** Production's model, written from `currentGltf` by `gen-current-glb` */
  currentGlb,
  /**
   * Has extra root which template model does not:
   * > root -> skeleton-root -> ...
   *
   * This permits us to attach a shadow quad and label to "root",
   * without them being affected by the skeleton's animation.
   */
  currentGltf,
  /** The clips `currentGlb` leaves out, an SCP's or an attack's, loaded once needed */
  currentLazyGlb,
};
