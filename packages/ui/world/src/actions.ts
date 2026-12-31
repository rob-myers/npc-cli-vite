/** The World's generic npc actions, for jsh to compose behaviours from, e.g. an SCP's attack — see `docs/scp-attacks.md` */
export { endStatueHold, nextTickOr, overhangs, pullOff, strikeNow, whileActing } from "./components/npc-attack";
export { lowerHead } from "./components/npc-crawl";
export { shudder } from "./components/npc-flinch";
export { follow } from "./components/npc-follow";
export { formOf, morph, releasePose, unmorph } from "./components/npc-morph";
export {
  attachAsLying,
  attachPair,
  letGo,
  letGoAt,
  pairAtOf,
  pairOf,
  settlePair,
  victimKeyOf,
} from "./components/npc-pair";
export { exitPortal, haulIn, portalEdge } from "./components/npc-portal";
export { scare } from "./components/npc-scare";
export { approach, canBeShoved, glide, lineClear, shoveNow, stumbleOff, unpin } from "./components/npc-shove";
export { springOff, standUp } from "./components/npc-spring-up";
export { touchFaceNow, walkBeside } from "./components/npc-touch-face";
export { snapWallRest, wallRestOf } from "./components/npc-wall-rest";
export { straighten } from "./components/npc-wounded";
export { bodyPartPoint } from "./service/gun-beam";
export { type NpcMarkKey, npcMarkKeys } from "./service/npc-marks";
