import type { UseStateRef } from "@npc-cli/util";
import { gunConfig } from "../const.env";
import { setLook } from "./npc-look";
import type { State as WorldState } from "./World";

/**
 * Does `action` as `npcKey`, else as no one (`null`), e.g. a door a game master presses.
 * Returns what it reports, e.g. `false` for an item with nowhere to go
 */
export function npcAct(w: UseStateRef<WorldState>, npcKey: null | string, action: JshCli.NpcAction): unknown {
  if (action.type === "door") return doorAct(w, action.keyless === true ? null : npcKey, action);
  if (action.type === "infiniteAmmo") return w.debug?.setInfiniteAmmo(action.on);
  const npc = npcKey === null ? undefined : w.n[npcKey];
  if (npc === undefined || npcKey === null) return false;
  const player = w.player.is(npcKey);
  switch (action.type) {
    case "look":
      return setLook(w, npc, action);
    case "crouch":
      return npc.anim.requestCrouch(action.level);
    case "crawl":
      return npc.anim.setCrawlPending(action.on);
    case "pose":
      return npc.anim.showClip(action.clip);
    case "hurry": {
      const on = action.on ?? !npc.anim.hurry;
      if (action.tap === true) {
        // never over a run of their own, which is its own to end
        if (player === false || on === w.player.runTap.on || (on === true && npc.anim.hurry === true)) return;
        w.player.runTap.on = on;
      } else if (player) {
        w.player.runTap.on = false; // theirs now, to end as they began it
        w.hud?.say(on ? "run" : "walk");
      }
      npc.anim.setHurry(on);
      return void w.hud?.update();
    }
    case "strafe":
      if (player) return w.player.flipStrafe(action.on);
      npc.anim.strafe.always = action.on ?? !npc.anim.strafe.always;
      return;
    case "arm":
      armOrDisarm(w, npcKey, action.on);
      w.hud?.update();
      return redraw(w);
    case "fire":
      return fire(w, npcKey, action.once === true);
    case "ceaseFire":
      w.e.autofires.get(npcKey)?.();
      return void w.e.autofires.delete(npcKey);
    case "reload":
      return w.guns?.reload(npcKey);
    case "aimPart":
      return w.guns?.aimPartOf(npcKey, action.part);
    case "level":
      w.guns?.tilt(npcKey, 0); // the aim let go
      return void w.hud?.update();
    case "draw": {
      const drawn = w.guns?.choose(npcKey, action.gunKey) === true;
      w.hud?.update();
      redraw(w);
      return drawn;
    }
    case "stow":
      w.guns?.stow(npcKey);
      return void w.hud?.update();
    case "unstow":
      w.guns?.unstow(npcKey);
      return void w.hud?.update();
    case "psi": {
      const on = action.on ?? !w.e.isPsiRaised(npcKey);
      if (on === true && w.e.hasItem(npcKey, "psi") === false) return false;
      w.e.setPsi(on, npcKey);
      w.hud?.update();
      redraw(w);
      return true;
    }
    case "dropItem":
      return w.e.dropItem(npcKey, action.name);
    case "dropAmmo":
      return w.guns?.dropAmmo(npcKey, action.ammo as Parameters<typeof w.guns.dropAmmo>[1]);
    case "ammo":
      return w.guns?.addAmmo(npcKey, action.ammo as Parameters<typeof w.guns.addAmmo>[1], action.count);
    default:
      return action satisfies never;
  }
}

/** A door opened, shut, locked or held, by `npcKey` with their access, else by no one */
function doorAct(
  w: UseStateRef<WorldState>,
  npcKey: null | string,
  action: Extract<JshCli.NpcAction, { type: "door" }>,
) {
  const { gdKey, op, held } = action;
  const door = w.door.byKey[gdKey];
  if (door === undefined) return false;
  const by = npcKey === null ? {} : { npcKey };
  switch (op) {
    case "open":
      return w.e.toggleDoor(gdKey, { open: true, held, ...by });
    case "close":
      return w.e.toggleDoor(gdKey, { close: true, held, ...by });
    case "toggle":
      return w.e.toggleDoor(gdKey, { ...by });
    case "lock":
      return w.e.toggleLock(gdKey, { lock: true });
    case "unlock":
      return w.e.toggleLock(gdKey, { unlock: true });
    case "toggleLock":
      return w.e.toggleLock(gdKey, {});
    case "hold":
      return w.door.setHeld(door, true);
    case "letGo":
      return w.door.setHeld(door, false);
  }
}

/** Raised, else lowered (`on`). Neither: arms them, lets go of a lock, else lowers. Arming needs a gun */
function armOrDisarm(w: UseStateRef<WorldState>, npcKey: string, on?: boolean) {
  if (w.guns === null) return;
  if (on === false) return w.guns.disarm(npcKey);
  // holstering needs no gun
  if (w.guns.isArmed(npcKey) === false && w.e.gunOf(npcKey) === undefined) return;
  if (on === true) return void (w.guns.isArmed(npcKey) || w.guns.arm(npcKey));
  if (w.guns.isLocked(npcKey))
    w.guns.arm(npcKey); // lets go of them first, still drawn
  else w.guns.toggle(npcKey);
}

/**
 * Raised, fires at whom its line crosses, else along it: an automatic or continuous gun on until `ceaseFire`.
 * Lowered, raises it. `once`: one shot, `false` if none left
 */
function fire(w: UseStateRef<WorldState>, npcKey: string, once: boolean) {
  if (once === true) return w.npcFocus?.fire(npcKey) === true;
  const raised = w.guns?.isArmed(npcKey) === true;
  w.npcFocus?.target(npcKey); // lowered, it is raised
  if (raised === false || w.disabled === true || w.guns === null) return;
  if (gunConfig[w.guns.lookOf(npcKey).kind].fire !== "single") return startAutofire(w, npcKey);
  if (w.npcFocus?.fire(npcKey) !== true && w.player.is(npcKey)) w.player.sayNoShot();
}

/** Fires now, then every `gunConfig[kind].everySecs` on game time, until `ceaseFire` or it cannot */
function startAutofire(w: UseStateRef<WorldState>, npcKey: string) {
  const step = () => {
    const gun = w.guns?.isArmed(npcKey) === true ? gunConfig[w.guns.lookOf(npcKey).kind] : null;
    if (gun === null || gun.fire === "single") return void w.e.autofires.delete(npcKey);
    // empty or reloading, it stops
    const fired = w.npcFocus?.fire(npcKey) === true;
    if (!fired && (w.player.is(npcKey) ? w.player.sayNoShot() : w.guns.whyNoShot(npcKey)) !== "blocked")
      return void w.e.autofires.delete(npcKey);
    w.e.autofires.set(npcKey, w.e.after(gun.everySecs, step));
  };
  step();
}

/** Shows a change: whilst paused by a whole update, else by the next frame, as a tick may have asked */
function redraw(w: UseStateRef<WorldState>) {
  if (w.disabled === true) w.view.forceUpdate();
  else w.r3f?.invalidate();
}
