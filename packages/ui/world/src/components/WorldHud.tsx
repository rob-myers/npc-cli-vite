import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { itemIconUrl } from "@npc-cli/media/icon";
import { cn, Tip, tw, useStateRef } from "@npc-cli/util";
import { soundMute } from "@npc-cli/util/sound-mute";
import {
  ArrowDownIcon,
  ArrowDownLeftIcon,
  ArrowDownRightIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowUpLeftIcon,
  ArrowUpRightIcon,
  ArrowUUpLeftIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  CheckIcon,
  CrosshairSimpleIcon,
  GearSixIcon,
  type Icon,
  LockIcon,
  PlugsIcon,
  PowerIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon,
  UserFocusIcon,
  XIcon,
} from "@phosphor-icons/react";
import "./world-hud.css";
import { deltaAngle } from "maath/misc";
import { AnimatePresence, type MotionValue, motion, useDragControls, useMotionValue } from "motion/react";
import { memo, useContext, useEffect, useReducer, useRef, useState } from "react";
import { type AmmoKind, ammoCarry, type ItemKind, shotOutcomes } from "../const.env";
import { type GunIconKey, gunIconConfig, gunIcons, gunStowedIcons } from "../service/gun-icon";
import { beamStyles, defaultLook, type GunLook } from "../service/gun-look";
import { type GunKind, gunColors, isGunKind } from "../service/gun-model";
import { flushWorldStores, getWorldStore, type HudLayout } from "../service/storage";
import { canSave, takeOverSaves } from "../service/tab-save-lock";
import { WorldContext } from "./world-context";

/**
 * The player's bar: psi, their phaser, their keys and what they carry, then follow, the compass
 * and an options menu — see `docs/inventory.md`. A slot is pressed, or its digit is. What they have is `w.e.carried`
 */
export default function WorldHud() {
  const w = useContext(WorldContext);
  const store = getWorldStore(w.key);

  const dragControls = useDragControls();
  const state = useStateRef(
    (): State => ({
      toasts: new Map(),
      options: new Map(),
      barEl: null,
      colEl: null,
      compassEl: null,
      dragged: false,
      itemsEl: null,
      itemsWrapEl: null,
      keptEl: null,
      keyless: true,
      menu: null,
      pressTimer: 0,
      longPressed: false,
      notice: null,
      noticeTimer: 0,

      selected: null,
      y: null as any,

      addOption(key, get) {
        state.options.set(key, get);
      },
      addToast(key, get) {
        state.toasts.set(key, get);
        state.update();
      },
      drop(name) {
        if (w.client === true) return;
        if (w.player.act({ type: "dropItem", name }) === false) {
          return state.say("cannot drop here"); // a quad needs a table
        }
        if (state.selected === name) state.selected = null;
        state.update();
        w.view.forceUpdate();
      },
      fitColumns() {
        const { colEl, itemsEl } = state;
        const rootH = w.rootEl?.clientHeight ?? 0;
        if (state.isColumn() === false || colEl === null || itemsEl === null || rootH === 0) return;
        // the slots scroll once the column would not fit, below the menu's on the left
        const menuH = state.getLayout() === "left" ? (w.menu.colEl?.offsetHeight ?? 0) + columnGap : 0;
        const restH = colEl.offsetHeight - itemsEl.offsetHeight + menuH;
        itemsEl.style.maxHeight = `${Math.max(columnSlotHeight, rootH - (w.menu.minY ?? 0) - columnGap - restH)}px`;
        itemsEl.style.touchAction = itemsEl.scrollHeight > itemsEl.clientHeight ? "pan-y" : "none";
        state.makeWay("menu");
      },
      getDragBounds() {
        const rootH = w.rootEl?.clientHeight ?? 0;
        if (state.isColumn() === false) return { top: Math.min(0, noticesHeight + hudBarHeight - rootH), bottom: 0 };
        const top = w.menu.minY ?? 0;
        return { top, bottom: Math.max(top, rootH - (state.colEl?.offsetHeight ?? 0) - columnGap) };
      },
      getItems() {
        // ammo has slots of its own, a case only passing through as it is put down
        return (w.e.carried[w.player.key]?.items ?? []).filter(
          (def) => isGunKind(def.meta?.item) === false && def.meta?.item !== "ammo",
        );
      },
      focusKept() {
        const button = state.keptEl?.querySelector<HTMLButtonElement>("button:not(:disabled)");
        if (button == null || state.keptEl?.contains(document.activeElement) === true) return false;
        button.focus();
        return true;
      },
      getToasts() {
        return [...state.toasts].flatMap(([key, get]) => {
          const toast = get();
          return toast === null ? [] : [{ ...toast, key }];
        });
      },
      getKept() {
        const { key } = w.player;
        /** Sat or lain they never strafe, aiming or not */
        const stood = w.player.get()?.posture === "stand";
        const kept: Kept[] = [];
        const armed = w.guns?.isArmed(key) === true;
        const framed = w.view?.follow === true && w.view.cameraMode === "embodied";
        const doing = w.decor.byKey[w.npc?.npcToDoable[key] ?? ""]?.meta.do;
        if (typeof doing === "string")
          kept.push({
            label: doableWords[doing] ?? doing,
            title: doing === "stand" ? "step off" : "get up",
            end: () => void w.e.getUp(key).catch((e: Error) => state.say(e.message)),
          });
        // aiming strafes them anyway: shown only if on before, its "x" greyed. Off, shown whilst latched: see `watchStrafe`
        if (armed && w.player.strafe) kept.push({ label: "strafe", title: "strafing whilst aiming" });
        else if (!armed && w.player.strafe)
          kept.push({ label: "strafe", title: "stop strafing: shift twice", end: () => w.player.toggleStrafe() });
        else if (!armed && stood) kept.push({ label: "strafe", title: "strafing on until the move keys change" });
        // one hud-toast for the look and the raised phaser's aim, so its number eases from one to the other: see `watchLook`
        if (armed) kept.push({ label: "look", title: "lower phaser: e", end: () => w.guns?.disarm(key) });
        else if (w.player.gaze || framed) kept.push({ label: "look", title: "far look: hold q" });
        // free, followed or follow.aim. In follow.aim, its "x" ends gaze mode alone, leaving them followed
        if (w.view?.follow === true && w.player.gaze)
          kept.push({ label: "follow", title: "stop follow.aim", end: () => w.player.toggleGaze() });
        else if (w.view?.follow === true)
          kept.push({ label: "follow", title: "stop following", end: () => w.view.setFollow(false) });
        else kept.push({ label: "follow", title: "" });
        if (w.guns?.reloadOf(key) != null) kept.push({ label: "reloading", title: "reloading: r reloads" });
        return kept;
      },
      getLayout() {
        return w.debug?.hudLayout ?? store.read().hudLayout;
      },
      getSavedY() {
        const saved = store.read();
        if (state.isColumn()) return saved.hudColumnY ?? defaultColumnY;
        return Math.max(state.getDragBounds().top, saved.hudY ?? 0);
      },
      lookMenu() {
        const { key } = w.player;
        const look = w.guns?.lookOf(key);
        if (look === undefined) return [];
        const set = (partial: null | Partial<GunLook>) => {
          w.guns.setLook(key, partial);
          state.update();
        };
        return [
          { label: `beam: ${look.style}`, keep: true, run: () => set({ style: cycle(beamStyles, look.style) }) },
          { label: `color: ${look.color}`, keep: true, run: () => set({ color: cycle(debugColors, look.color) }) },
          { label: "reset look", keep: true, run: () => set(null) },
        ];
      },
      isColumn() {
        return state.getLayout() !== "bar";
      },
      makeWay(moved) {
        const { colEl: menuEl, colY: menuY, minY } = w.menu;
        const rootH = w.rootEl?.clientHeight ?? 0;
        if (state.getLayout() !== "left" || state.colEl === null || !menuEl || rootH === 0) return;
        const hud = { y: state.y, h: state.colEl.offsetHeight };
        const menu = { y: menuY, h: menuEl.offsetHeight };
        const [a, b] = moved === "hud" ? [hud, menu] : [menu, hud];
        const [at, bt] = [a.y.get(), b.y.get()];
        if (at + a.h + columnGap <= bt || bt + b.h + columnGap <= at) return;
        // pushed along, else hopped over
        const below = at + a.h + columnGap;
        const above = at - columnGap - b.h;
        const fitsBelow = below + b.h <= rootH - columnGap;
        const fitsAbove = above >= minY;
        if (fitsBelow && (bt + b.h / 2 >= at + a.h / 2 || fitsAbove === false)) b.y.set(below);
        else if (fitsAbove) b.y.set(above);
      },
      passRightPress(e) {
        const target = e.target as Element;
        // a portalled menu's press bubbles here too, but is not within
        if (e.button !== 2 || !e.currentTarget.contains(target) || target.closest("[data-menu]") !== null) return;
        w.view.forwardPointer(e);
      },
      pressGun(i) {
        const { key } = w.player;
        const def = w.e.gunsOf(key)[i];
        if (def !== undefined && def.key !== w.e.gunOf(key)?.key) return w.player.chooseGun(i);
        // stowed, a press draws it lowered
        if (w.guns?.isStowed(key) === true) w.player.act({ type: "unstow" });
        else w.player.toggleArm();
      },
      persistY() {
        store.patch(state.isColumn() ? { hudColumnY: state.y.get() } : { hudY: state.y.get() });
      },
      press(index) {
        if (w.client === true) return;
        if (index === 0) w.player.togglePsi();
        else if (index === 1 || index < 0) state.pressGun(index === 1 ? 0 : -index);
        else if (index > 2) {
          const def = state.getItems()[index - 3];
          if (def === undefined) return;
          state.selected = state.selected === def.key ? null : def.key;
        }
        state.update();
        w.view.forceUpdate();
      },
      scrollItems(dir) {
        const el = state.itemsEl;
        if (el === null) return;
        const slotPx = el.firstElementChild?.getBoundingClientRect() ?? { width: 60, height: 60 };
        if (state.isColumn()) el.scrollBy({ top: dir * slotPx.height, behavior: "smooth" });
        else el.scrollBy({ left: dir * slotPx.width, behavior: "smooth" });
      },
      syncItemsScroll() {
        const [el, wrap] = [state.itemsEl, state.itemsWrapEl];
        if (el === null || wrap === null) return;
        const [at, size, seen] = state.isColumn()
          ? [el.scrollTop, el.scrollHeight, el.clientHeight]
          : [el.scrollLeft, el.scrollWidth, el.clientWidth];
        wrap.toggleAttribute("data-more-start", at > 1);
        wrap.toggleAttribute("data-more-end", at + seen < size - 1);
      },
      syncKeyless() {
        const wrap = w.view?.canvas?.closest("[tabindex]");
        const keyless = !(document.hasFocus() && document.activeElement === wrap);
        if (keyless === state.keyless) return;
        state.set({ keyless });
        // focus gone elsewhere on the page flashes the bar. Leaving the window is plain enough
        if (keyless && document.hasFocus()) state.barEl?.animate(keylessFlash, { duration: 400, easing: "ease-out" });
      },
      removeToast(key) {
        if (state.toasts.delete(key)) state.update();
      },
      say(notice) {
        window.clearTimeout(state.noticeTimer);
        state.noticeTimer = window.setTimeout(() => state.set({ notice: null }), noticeMs);
        if (state.notice !== notice) state.set({ notice }); // the same again only stays longer
      },
      syncCompass() {
        const { compassEl: el } = state;
        if (el === null || w.view === undefined) return;
        const { compassPoint, wasdSkew } = w.view;
        const letter = compassLetters[compassPoint];
        el.querySelector("title")?.replaceChildren(`w heads ${letter}`);
        el.querySelector("text")?.replaceChildren(letter);
        el.querySelector("path")?.setAttribute("transform", `rotate(${(wasdSkew * 180) / Math.PI})`);
      },
      async takeOverSaves() {
        if ((await takeOverSaves(w.key)) === false) return;
        // this tab's World is saved over the other's
        w.e.persistNpcs();
        w.e.persistDecor();
        flushWorldStores(w.key, w.mapKey);
        w.view.focus();
      },
      watchFollow(el) {
        if (el === null || w.r3f == null) return;
        const wordEl = el.querySelector("[data-follow-word]");
        return w.e.addFrameCallback(() => {
          // the view follows them, and they the pointer
          const word = w.view.follow === false ? "free" : w.player.gaze ? "follow.aim" : "followed";
          if (wordEl && wordEl.textContent !== word) wordEl.textContent = word;
          if (wordEl === null) return;
          const followAim = word === "follow.aim";
          wordEl.classList.toggle("text-sky-300", followAim);
          wordEl.classList.toggle("italic", followAim);
          pulse(wordEl, followAim && w.disabled === false);
        });
      },
      watchLook(el) {
        if (el === null || w.r3f == null) return;
        const wordEl = el.querySelector("[data-look-word]");
        const reachEl = el.querySelector<HTMLElement>("[data-look-reach]");
        /** The number as shown, eased towards the one it reads */
        let shown: null | number = null;
        let lastMs = performance.now();
        return w.e.addFrameCallback(() => {
          const { key, gaze } = w.player;
          const armed = w.guns?.isArmed(key) === true;
          const framed = w.view.follow === true && w.view.cameraMode === "embodied";
          const reach = framed ? w.player.lookReach() : null;
          const far = framed ? w.player.look.far : null;
          const blocked = armed ? w.guns.isDrawnIn(key) === true : gaze && w.player.isGazeYielding();
          el.classList.toggle("gone", !(armed || gaze || reach !== null));
          el.classList.toggle("blocked", blocked);
          // raised: "aim" whilst a far look is on, else "drawn". Lowered: the focal distance
          const word = armed ? (w.player.look.far !== null ? "aim" : "drawn") : `focal${far !== null ? " max" : ""}`;
          if (wordEl && wordEl.textContent !== word) wordEl.textContent = word;
          /** Out through a hull window: no range to read, so the last stays, greyed */
          const out = armed ? w.npcFocus?.endsInNothing(key) === true : far?.out === true;
          const target = out ? null : armed ? (w.npcFocus?.reachOf(key) ?? null) : reach;
          const now = performance.now();
          const alpha = 1 - Math.exp((-readoutRate * (now - lastMs)) / 1000);
          // never a NaN: eased, it would stick
          if (target !== null && Number.isFinite(target))
            shown = shown === null || !Number.isFinite(shown) ? target : shown + (target - shown) * alpha;
          // raised, the dot comes a moment after: until then the look's number stays, to ease from
          else if (armed === false && out === false) shown = null;
          lastMs = now;
          setReadout(reachEl, shown);
          reachEl?.classList.toggle("out", out);
          /** Not the tap's distance but a passing one: steered by gaze mode, or a max look */
          const steered = framed && !armed && (far !== null || w.player.look.steer !== null);
          reachEl?.classList.toggle("steer", steered && !out);
        });
      },
      watchStrafe(el) {
        if (el === null || w.r3f == null) return;
        /** A latch keeps it up once strafe mode is off, never brings it up: lowering the phaser latches too */
        let shown = false;
        return w.e.addFrameCallback(() => {
          const { strafe, strafeLatch } = w.player;
          const latched = strafe === false && w.guns?.isArmed(w.player.key) !== true && !!strafeLatch;
          shown = strafe || (latched && shown);
          el.classList.toggle("gone", !shown);
          el.classList.toggle("latched", latched && shown);
          el.classList.toggle("blocked", w.player.get()?.posture !== "stand");
        });
      },
    }),
  );

  w.hud = state;

  /** The bar along the bottom, or a column on either side: by default on the right on touch */
  const layout = state.getLayout();
  const column = layout !== "bar";
  const tipSide = tipSideOf(layout);
  const outerClass = column ? cn(columnBarClass, layout === "left" ? "left-0" : "right-0") : barClass;

  state.y = useMotionValue(state.getSavedY());
  /** Dragged up and down by any part of it, as the menu is: a slot pressed is then no press */
  const dragProps = {
    ref: (el: null | HTMLDivElement) => void (state.colEl = el),
    style: { y: state.y },
    drag: "y",
    dragListener: false,
    dragControls,
    dragConstraints: state.getDragBounds(),
    dragMomentum: false,
    dragElastic: 0,
    onPointerDown(e: React.PointerEvent) {
      // an overflowing column's slots scroll instead
      if (state.itemsEl?.style.touchAction === "pan-y" && state.itemsEl.contains(e.target as Node)) return;
      dragControls.start(e);
    },
    onDrag: () => state.makeWay("hud"),
    onDragStart: () => void (state.dragged = true),
    onDragEnd() {
      state.persistY();
      if (layout === "left") w.menu.persistY?.();
      requestAnimationFrame(() => (state.dragged = false));
    },
  } as const;

  /** Rerenders on the player's events. The camera zooms by a wheel or pinch over the bar, as over the World */
  useEffect(() => {
    const sub = w.events.subscribe({
      next(e) {
        if (rerenderOn.has(e.key) === false) return;
        if ("npcKey" in e && e.npcKey !== w.player.key) return;
        state.update();
      },
    });
    /** Fingers down on the bar, handed to the camera once they pinch */
    const touches = new Map<number, PointerEvent>();
    const onTouchEnd = (e: PointerEvent) => void touches.delete(e.pointerId);
    const ctrl = new AbortController();
    const { signal } = ctrl;
    state.barEl?.addEventListener(
      "wheel",
      (e) => {
        // a sideways scroll is the row's own, unless it is a trackpad pinch
        if (e.ctrlKey === true || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) w.view.controls?.onMouseWheel(e);
      },
      { passive: false, signal },
    );
    state.barEl?.addEventListener(
      "pointerdown",
      (e) => {
        const { controls } = w.view;
        if (e.pointerType !== "touch" || controls === null) return;
        touches.set(e.pointerId, e);
        if (touches.size + controls.pointers.length < 2) return;
        // a second finger: no slot press nor drag of the bar
        window.clearTimeout(state.pressTimer);
        dragControls.cancel();
        for (const t of touches.values()) if (controls.pointerIndex(t) === -1) controls.onPointerDown(t);
      },
      { signal },
    );
    document.addEventListener("pointerup", onTouchEnd, { signal });
    document.addEventListener("pointercancel", onTouchEnd, { signal });
    // greyed whilst the World misses keys
    for (const type of ["focusin", "focusout"]) document.addEventListener(type, state.syncKeyless, { signal });
    for (const type of ["focus", "blur"]) window.addEventListener(type, state.syncKeyless, { signal });
    state.syncKeyless();
    return () => {
      sub.unsubscribe();
      ctrl.abort();
    };
  }, []);

  // whether items are scrolled out of view: after each render, as what is carried changes, and as the bar resizes
  useEffect(() => state.syncItemsScroll());
  useEffect(() => {
    if (state.itemsEl === null) return;
    const observer = new ResizeObserver(() => state.syncItemsScroll());
    observer.observe(state.itemsEl);
    return () => observer.disconnect();
  }, []);

  /** The column makes way for the menu's as either grows */
  useEffect(() => {
    state.y.set(state.getSavedY());
    if (column === false) {
      state.itemsEl?.style.removeProperty("max-height");
      state.itemsEl?.style.removeProperty("touch-action");
      return;
    }
    const observer = new ResizeObserver(() => state.fitColumns());
    for (const el of [state.colEl, w.rootEl]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [layout]);

  // neither psi nor guns are mirrored
  if (w.client === true)
    return (
      <div
        ref={(el) => void (state.barEl = el)}
        className={cn(outerClass, state.keyless && "grayscale", "transition-[filter] duration-300")}
        onPointerDown={state.passRightPress}
        onContextMenu={(e) => e.preventDefault()}
      >
        <motion.div className={column ? columnClass : rowClass} {...dragProps}>
          <PlayerButtons column={column} />
        </motion.div>
      </div>
    );

  const { key: playerKey } = w.player;
  /** The kept hud-toasts a frame callback words or shows: see each `watch…` */
  const watchOf: Partial<Record<string, (el: null | HTMLDivElement) => undefined | (() => void)>> = {
    follow: state.watchFollow,
    look: state.watchLook,
    strafe: state.watchStrafe,
  };
  const big = w.touchDevice;

  const heldDoors = w.e.getHeldDoors(playerKey) ?? [];
  const keyCount = heldDoors.length;
  const psiOn = w.e.isPsiRaised();
  const gunDef = w.e.gunOf(playerKey);
  const gunKind = gunDef?.meta?.item as undefined | GunKind;
  const guns = w.e.gunsOf(playerKey);
  /** Their slots go weakest first, the one in hand among them */
  const handIndex = Math.max(0, guns.indexOf(gunDef as Geomorph.DecorDef));
  /** Their spare ammo by kind, a slot each */
  const spares = w.e.carried[playerKey]?.ammo ?? {};
  const hasGun = gunKind !== undefined;
  const armed = w.guns?.isArmed(playerKey) === true;
  const stowed = w.guns?.isStowed(playerKey) === true;
  /** None before the canvas: their refs watch it each frame */
  const kept = w.threeReady === true ? state.getKept() : [];
  /** The look and follow hud-toasts, side by side, joined as one */
  const joined = kept.some((k) => k.label === "look") && kept.some((k) => k.label === "follow");
  const toasts = w.threeReady === true ? state.getToasts() : [];
  const muted = soundMute.get();
  const dead = w.shields?.isDead(playerKey) === true;

  /** By slot, what a right-click on it offers */
  const menus: Record<number, undefined | SlotMenuItem[]> = {};

  /** Sets and saves the shot debug's choice */
  const setShot = (e: React.MouseEvent, shot: Partial<Pick<typeof w.debug, "forceShot" | "shotAuto">>) => {
    e.stopPropagation();
    w.debug.set(shot);
    store.patch(shot);
    state.update();
    w.view.focus();
  };
  /** Debug hud-toast: how every shot ends (Shift cycles back), beside **auto**, which leaves it to `w.guns.decide`. Its "x" hides it */
  const shotDebug = w.debug?.hudDebugShown.includes("phaser") === true && (
    <motion.div key="shot" {...toastMotion}>
      <div className={cn(keptInnerClass, "pl-0.5")}>
        <div className="flex">
          <Tip content="shot debug: how every shot ends. Shift goes back" side="bottom">
            <button
              type="button"
              className={cn(debugBadgeClass, "rounded-r-none", w.debug.shotAuto && "text-neutral-500")}
              onClick={(e) =>
                // on auto, a press takes over again at what it showed
                setShot(e, {
                  forceShot: w.debug.shotAuto ? w.debug.forceShot : cycle(shotOutcomes, w.debug.forceShot, e.shiftKey),
                  shotAuto: false,
                })
              }
            >
              {w.debug.forceShot}
            </button>
          </Tip>
          <Tip content="shot debug auto: jsh trauma decides each shot" side="bottom">
            <button
              type="button"
              className={cn(debugBadgeClass, "rounded-l-none border-l-0", !w.debug.shotAuto && "text-neutral-500")}
              onClick={(e) => setShot(e, { shotAuto: !w.debug.shotAuto })}
            >
              auto
            </button>
          </Tip>
        </div>
        <Tip content="hide shot debug" side="bottom">
          <button
            type="button"
            className={toastButtonClass}
            onClick={() => {
              w.debug.toggleHudDebug("phaser", false);
              w.view.focus();
            }}
          >
            <XIcon className="size-3" weight="bold" />
          </button>
        </Tip>
      </div>
    </motion.div>
  );
  const slot = (index: number, opts: SlotOpts, children: React.ReactNode) => {
    menus[index] = opts.menu;
    return (
      <Tip
        key={index}
        content={opts.hotkey === undefined ? opts.title : `${opts.title}: ${opts.hotkey}`}
        side={tipSide}
      >
        <div
          className={cn(
            "group pointer-events-auto relative grid shrink-0 cursor-pointer place-items-center rounded-md",
            column === false && "touch-pan-x",
            opts.plain !== true && "hover:ring-1 hover:ring-yellow-200/25",
            slotSizeClass(big, column),
            opts.active === true && opts.plain !== true && "bg-yellow-200/10 ring-1 ring-yellow-200/25",
            opts.had === false && "*:opacity-25",
            opts.className,
          )}
          style={opts.style}
          data-menu={opts.menu?.length ? "" : undefined}
          // the canvas keeps the focus: Enter there unpauses, and would press this again too
          onMouseDown={(e) => e.preventDefault()}
          onContextMenu={(e) => {
            e.preventDefault();
            if (opts.menu?.length) state.set({ menu: { index, el: e.currentTarget } });
          }}
          // a hold does `onLong`, else on touch, which has no right-click, opens the menu. A scroll of the row calls it off
          onPointerDown={(e) => {
            state.longPressed = false;
            const { onLong } = opts;
            if (e.button !== 0 || (onLong === undefined && (e.pointerType !== "touch" || !opts.menu?.length))) return;
            const el = e.currentTarget;
            window.clearTimeout(state.pressTimer);
            state.pressTimer = window.setTimeout(() => {
              if (state.dragged === true) return;
              state.longPressed = true;
              if (onLong !== undefined) onLong();
              else state.set({ menu: { index, el } });
            }, longPressMs);
          }}
          onPointerUp={() => window.clearTimeout(state.pressTimer)}
          onPointerCancel={() => window.clearTimeout(state.pressTimer)}
          onPointerLeave={() => window.clearTimeout(state.pressTimer)}
          onClick={() => {
            if (state.longPressed === true || state.dragged === true) return; // the hold was the press, or a drag
            state.press(index);
            w.view.focus();
          }}
        >
          {children}
          {opts.drop !== undefined && (
            <Tip content={`drop ${opts.title}`} side={tipSide}>
              <button
                type="button"
                tabIndex={-1}
                className={cn(
                  "absolute top-0.5 right-0.5 cursor-pointer place-items-center rounded-full border border-sky-300/50 bg-sky-950 text-sky-100 opacity-100! hover:border-red-400/70 hover:text-red-300",
                  big ? "size-7" : "size-5",
                  opts.active === true && opts.plain !== true ? "grid" : "hidden group-hover:grid",
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  state.drop(opts.drop as string);
                  w.view.focus();
                }}
              >
                <XIcon className="size-3" weight="bold" />
              </button>
            </Tip>
          )}
        </div>
      </Tip>
    );
  };
  /** Another gun they carry, holstered: a press draws it in place of the one in hand */
  const holsteredSlot = (def: Geomorph.DecorDef, i: number) => {
    const kind = def.meta?.item as GunKind;
    return slot(
      gunSlotOf(i),
      {
        title: `${kind} (holstered)`,
        hotkey: `${i + 1}`,
        had: true,
        active: false,
        plain: true,
        drop: def.key,
        menu: [
          { label: "draw", run: () => w.player.act({ type: "draw", gunKey: def.key }) },
          { label: "drop", run: () => state.drop(def.key) },
        ],
      },
      <GunIcon armed={false} stowed locked={false} dead={false} kind={kind} />,
    );
  };

  /** A kept hud-toast: its word, then its "x" (or arrow) */
  /** In follow.aim, the arrow keys' lock, shown in the follow hud-toast */
  const LockArrow = w.player?.gaze === true && w.player.aimLock !== null ? arrowIconOf(w.player.aimLock.codes) : null;
  /** In follow.aim, whom a held aim locks on to, e.g. a piped jsh `aim`: shown in the follow hud-toast */
  const lockedOn = w.player?.gaze === true && w.guns?.holdsAim(w.player.key) === true;
  const keptToast = ({ label, title, end }: Kept) => (
    <motion.div
      key={label}
      {...toastMotion}
      exit={label === "look" ? slowExit : toastMotion.exit}
      className={cn(joined && label === "follow" && "-ml-0.5")}
    >
      <Tip content={end === undefined && label !== "follow" ? title : undefined} side="bottom">
        <div
          ref={watchOf[label]}
          // shown by a frame callback, so from `gone` until its first frame says otherwise
          className={cn(keptClass, (label === "look" || label === "strafe") && "gone")}
        >
          <div
            className={cn(
              keptInnerClass,
              joined && label === "look" && "rounded-r-none",
              joined && label === "follow" && "rounded-l-none border-neutral-700 border-l",
            )}
          >
            {label === "look" ? (
              <>
                <span data-look-word />
                <span data-look-reach className={`${readoutClass} gone`} />
              </>
            ) : (
              <Tip content={label === "follow" ? followTip : undefined} side="bottom">
                <span data-follow-word={label === "follow" ? "" : undefined}>
                  {label === "follow" ? "followed" : label}
                </span>
              </Tip>
            )}
            {label === "follow" && LockArrow !== null && (
              <Tip content="unlock facing: hold f" side="bottom">
                <button
                  type="button"
                  className={toastButtonClass}
                  onClick={() => {
                    w.player.unlockAim();
                    w.view.focus();
                  }}
                >
                  <LockArrow className="size-3 text-sky-300" weight="bold" />
                </button>
              </Tip>
            )}
            {label === "follow" && lockedOn && (
              <Tip content="let go of the lock: hold e or f" side="bottom">
                <button
                  type="button"
                  className={toastButtonClass}
                  onClick={() => {
                    w.player.act({ type: "level" });
                    w.view.focus();
                  }}
                >
                  <CrosshairSimpleIcon className="size-3 text-orange-400" weight="bold" />
                </button>
              </Tip>
            )}
            <Tip content={end === undefined ? undefined : title} side="bottom">
              <button
                type="button"
                disabled={end === undefined}
                className={cn(
                  toastButtonClass,
                  (label === "look" || label === "follow") && end === undefined && "hidden",
                )}
                onClick={() => {
                  end?.();
                  state.update(); // e.g. the binoculars grey
                  w.view.focus();
                }}
              >
                <XIcon className="size-3" weight="bold" />
              </button>
            </Tip>
          </div>
        </div>
      </Tip>
    </motion.div>
  );

  return (
    <>
      {/* at the World's top, clear of the bar wherever it is dragged */}
      <div
        className={cn(
          noticesClass,
          !w.e?.bootedAt && "opacity-0",
          state.keyless && "grayscale",
          "transition-[filter] duration-300",
        )}
        onPointerDown={state.passRightPress}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* on a line of its own, above the rest */}
        <AnimatePresence initial={false} mode="popLayout">
          {w.wasReadyFor.size === 0 && (
            <motion.div key="disconnected" {...toastMotion}>
              {/* a popover, opened by a click or tap */}
              <Popover.Root>
                <Popover.Trigger
                  className="pointer-events-auto flex cursor-help items-center gap-1 rounded bg-neutral-900/90 px-2 py-0.5 text-sky-300"
                  onClick={() => w.view.focus()}
                >
                  <PlugsIcon className="size-4" />
                  <span>disconnected</span>
                </Popover.Trigger>
                <Popover.Portal container={w.rootEl}>
                  <Popover.Positioner side="right" sideOffset={4} className="z-50">
                    <Popover.Popup
                      initialFocus={false}
                      finalFocus={false}
                      className="rounded bg-neutral-900/90 px-2 py-0.5 text-xs text-sky-100"
                    >
                      connect a tty or world
                    </Popover.Popup>
                  </Popover.Positioner>
                </Popover.Portal>
              </Popover.Root>
            </motion.div>
          )}
          {canSave(w.key) === false && (
            <motion.div key="read-only" {...toastMotion}>
              <div className="pointer-events-auto flex items-center gap-1 rounded bg-neutral-900/90 py-0.5 pr-0.5 pl-2 text-amber-300">
                <span>read-only</span>
                <Tip content="another tab saves this World: save here instead" side="bottom">
                  <button
                    type="button"
                    className="cursor-pointer rounded px-1.5 text-neutral-300 hover:bg-neutral-700 hover:text-white"
                    onClick={() => void state.takeOverSaves()}
                  >
                    take over
                  </button>
                </Tip>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div ref={(el) => void (state.keptEl = el)} className="contents">
          {/* jsh's on a second line, e.g. a pick's, yet first in the tab order */}
          <div className="order-1 flex items-center gap-0.5 empty:hidden">
            <AnimatePresence initial={false} mode="popLayout">
              {toasts.map((toast) => (
                <motion.div key={toast.key} {...toastMotion}>
                  <JshToast toast={toast} />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          {/* kept whilst aiming, strafing, looking, following or capped, an "x" ending each, greyed if it may not be. Then sound, muted or not */}
          <div className="flex items-center gap-0.5">
            <AnimatePresence initial={false} mode="popLayout">
              {kept.map(keptToast)}
              {shotDebug}
            </AnimatePresence>
            <Tip content={muted ? "unmute sound" : "mute sound"} side="bottom">
              <motion.button
                layout
                type="button"
                className={cn(
                  "pointer-events-auto flex cursor-pointer items-center gap-1 rounded bg-neutral-900/90 px-2 py-0.5 hover:text-sky-200",
                  // disconnected, it greys whether muted or not
                  (muted || w.wasReadyFor.size === 0) && "text-neutral-400",
                )}
                onClick={() => {
                  soundMute.set(!muted);
                  state.update();
                  w.view.focus();
                }}
              >
                {muted ? <SpeakerSlashIcon className="size-4" /> : <SpeakerHighIcon className="size-4" />}
                <span>{muted ? "muted" : "unmuted"}</span>
              </motion.button>
            </Tip>
          </div>
        </div>
        <AnimatePresence>
          {state.notice !== null && (
            <motion.div key="notice" {...toastMotion} className="order-2 rounded bg-neutral-900/90 px-2 py-0.5">
              {state.notice}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div
        ref={(el) => void (state.barEl = el)}
        className={cn(outerClass, state.keyless && "grayscale", "transition-[filter] duration-300")}
        onPointerDown={state.passRightPress}
        onContextMenu={(e) => e.preventDefault()}
      >
        <motion.div className={column ? columnClass : rowClass} {...dragProps}>
          {/* what they are, kept in view: psi, the gun and keys */}
          <div className={cn("pointer-events-none flex shrink-0", column ? "flex-col" : "p-1")}>
            {slot(
              0,
              { title: "psi", hotkey: "q", had: w.e.hasItem(playerKey, "psi"), active: psiOn, plain: true },
              <BrainIcon firing={psiOn} paused={w.disabled} />,
            )}
            {guns.map((def, i) => i < handIndex && holsteredSlot(def, i))}
            {slot(
              gunSlotOf(handIndex),
              {
                title: `${gunKind ?? "gun"}${dead ? " (deactivated)" : stowed ? " (stowed)" : ""}`,
                hotkey: guns.length > 1 ? `e, ${handIndex + 1}` : "e",
                had: true, // empty, its own icon says so
                active: armed,
                plain: true,
                drop: gunDef?.key,
                onLong: hasGun && !stowed ? () => w.player.act({ type: "stow" }) : undefined,
                // dropped without drawing it first, and with the phaser debug its look
                menu:
                  gunKind !== undefined
                    ? [
                        stowed
                          ? { label: "draw", run: () => w.player.act({ type: "unstow" }) }
                          : { label: "stow", run: () => w.player.act({ type: "stow" }) },
                        {
                          label: "reload",
                          run: () => w.player.act({ type: "reload" }) === false && state.say("cannot reload"),
                        },
                        { label: "drop", run: () => state.drop(gunDef?.key as string) },
                        ...(w.debug?.hudDebugShown.includes("phaser") === true ? state.lookMenu() : []),
                      ]
                    : undefined,
              },
              <>
                {gunKind === undefined ? (
                  <NoGunIcon />
                ) : (
                  <GunIcon
                    armed={armed}
                    stowed={stowed}
                    locked={w.guns?.isLocked(playerKey) === true}
                    dead={dead}
                    kind={gunKind}
                  />
                )}
              </>,
            )}
            {guns.map((def, i) => i > handIndex && holsteredSlot(def, i))}
            {slot(
              2,
              {
                title: "keys",
                had: keyCount > 0,
                active: false,
                plain: true,
                menu: heldDoors.map((gdKey) => ({
                  label: `split ${gdKey}`,
                  run: () => w.e.unchainKey(playerKey, gdKey),
                })),
              },
              <>
                <ItemIcon kind="keychain" />
                {keyCount > 0 && <span className={countBadgeClass}>{keyCount}</span>}
              </>,
            )}
          </div>
          {/* what they carry, scrolled, faded with a caret at an edge with more beyond: the buttons after stay in view */}
          <div
            ref={(el) => void (state.itemsWrapEl = el)}
            // in a bar, it narrows first, but never past one slot and its padding
            className={cn(
              "hud-items-wrap group/items relative flex",
              column ? "column min-h-0 flex-col" : cn("min-w-0 shrink-[100]", big ? "min-w-14.5" : "min-w-17"),
            )}
          >
            <div
              ref={(el) => void (state.itemsEl = el)}
              onScroll={() => state.syncItemsScroll()}
              className={cn("hud-items", column ? columnItemsClass : cn(itemsClass, "flex-1"))}
            >
              {state.getItems().map((def, i) =>
                slot(
                  i + 3,
                  {
                    title: [def.meta?.label ?? def.meta?.item, def.meta?.door].filter(Boolean).join(" "),
                    had: true,
                    active: state.selected === def.key,
                    drop: def.key,
                    // a keycard for a door joins the keys
                    menu: [
                      ...(def.meta?.door
                        ? [{ label: "add to keychain", run: () => w.e.chainKey(playerKey, def.key) }]
                        : []),
                      { label: "drop", run: () => state.drop(def.key) },
                    ],
                  },
                  <>
                    <ItemIcon kind={def.meta?.item} />
                    {def.meta?.door && (
                      <span className="absolute right-1 bottom-0.5 text-[10px] leading-3 text-sky-100 [text-shadow:0_0_3px_#000,0_0_3px_#000]">
                        {def.meta.door}
                      </span>
                    )}
                  </>,
                ),
              )}
              {ammoOrder
                .filter((ammo) => (spares[ammo] ?? 0) > 0)
                .map((ammo, i, kinds) => {
                  const count = Math.floor(spares[ammo] ?? 0);
                  return slot(
                    3 + state.getItems().length + i,
                    {
                      title: `${ammo} ${count}/${ammoCarry[ammo]}`,
                      had: true,
                      active: false,
                      plain: true,
                      // stacked, each tucked behind the one before: every count stays in view
                      className: i > 0 ? (column ? "-mt-7" : "-ml-7") : undefined,
                      style: { zIndex: kinds.length - i },
                      menu: [
                        {
                          label: `drop ${count} ${ammo}`,
                          run: () =>
                            w.player.act({ type: "dropAmmo", ammo }) === false && state.say("cannot drop here"),
                        },
                      ],
                    },
                    <>
                      <AmmoIcon ammo={ammo} />
                      <span className={ammoBadgeClass}>{count}</span>
                    </>,
                  );
                })}
            </div>
            {(["start", "end"] as const).map((side) => (
              <button
                key={side}
                type="button"
                tabIndex={-1}
                aria-label={`more items ${side === "start" ? "before" : "after"}`}
                className={cn(
                  "pointer-events-auto absolute z-10 hidden cursor-pointer place-items-center rounded-full bg-neutral-900/80 p-0.5 text-yellow-100 ring-1 ring-yellow-200/30",
                  side === "start" ? "group-data-[more-start]/items:grid" : "group-data-[more-end]/items:grid",
                  column
                    ? cn("left-1/2 -translate-x-1/2", side === "start" ? "top-0" : "bottom-0")
                    : cn("top-1/2 -translate-y-1/2", side === "start" ? "left-0" : "right-0"),
                )}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => state.scrollItems(side === "start" ? -1 : 1)}
              >
                {(() => {
                  const Caret = (column ? [CaretUpIcon, CaretDownIcon] : [CaretLeftIcon, CaretRightIcon])[
                    side === "start" ? 0 : 1
                  ];
                  return <Caret className="size-3" weight="bold" />;
                })()}
              </button>
            ))}
          </div>
          <PlayerButtons column={column} />
        </motion.div>

        <Menu.Root open={state.menu !== null} onOpenChange={(open) => open || state.set({ menu: null })} modal={false}>
          <Menu.Portal container={w.rootEl}>
            <Menu.Positioner
              anchor={state.menu?.el}
              side={layout === "bar" ? "top" : layout === "left" ? "right" : "left"}
              sideOffset={6}
              className="z-50"
            >
              <Menu.Popup className="pointer-events-auto max-h-48 select-none overflow-y-auto rounded-md border border-neutral-700 bg-neutral-800/90 py-1 text-xs shadow-lg">
                {menus[state.menu?.index ?? -1]?.map(({ label, run, keep }, i) => (
                  <Menu.Item
                    // by place: a debug item's label changes as it is pressed
                    key={i}
                    closeOnClick={keep !== true}
                    className={cn(
                      "cursor-pointer px-3 py-1 text-neutral-300 hover:bg-neutral-700",
                      big && "py-2 text-sm",
                    )}
                    onClick={() => {
                      run();
                      w.view.focus();
                    }}
                  >
                    {label}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </>
  );
}

/** The player themself, after the slots or atop a column: where the camera stands by them, and how they go */
function PlayerButtons({ column }: { column: boolean }) {
  const w = useContext(WorldContext);
  const tipSide = tipSideOf(w.hud?.getLayout() ?? "bar");
  const follow = w.view?.follow === true; // the view mounts after us
  const followFlash = useChangeCount(follow);
  const farLook = w.player?.look.far != null;
  /** A tap toggles follow; held whilst not following, a pan to the player */
  const followPress = useLongPress(
    () => w.view.setFollow(!follow),
    () => follow === false && (w.view.lookAtPlayer(), true),
  );
  /** Touch's compass, following alone: a tap toggles a far look; held whilst there is none, one until let go */
  const farPress = useLongPress(
    () => follow && w.player.toggleFarLook(),
    () => follow && w.player.look.far === null && (w.player.setFarLook(true), true),
    () => w.player.setFarLook(false),
  );
  const big = w.touchDevice;
  const buttonClass = cn(
    playerButtonClass(big),
    // rounded only at the ends: the first here, the menu's at the other
    column ? "first-of-type:rounded-t-md" : "first-of-type:rounded-l-md",
  );
  const iconSize = playerIconSize(big);

  return (
    <div
      className={cn(playerGroupClass(big, column), column ? "order-first mb-2 shrink-0 flex-col" : "ml-4 min-w-0")}
      // the canvas keeps the focus
      onMouseDown={(e) => e.preventDefault()}
    >
      {/* a narrow bar scrolls these after the carried items, never what follows, the fire button */}
      <div className={cn("flex min-w-0", column ? "flex-col" : "overflow-x-auto [scrollbar-width:none]")}>
        {/* follow on (white) or off, as `f`. Held whilst off, a pan to the player */}
        <Tip content={`follow ${follow ? "on" : "off"}: f${follow ? "" : ", held: to the player"}`} side={tipSide}>
          <div className={buttonClass} {...followPress}>
            <AnimatePresence>
              {w.view?.lookingAt === true && (
                // pulses whilst a pan is under way, which a black screen or a paused world would hide
                <motion.div
                  className="pointer-events-none absolute inset-0 bg-white/60"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 0.5 }}
                  exit={{ opacity: 0, transition: { duration: lookingAtFadeMs / 1000, ease: "easeOut" } }}
                  transition={{ duration: lookingAtPulseMs / 1000, repeat: Infinity, repeatType: "reverse" }}
                />
              )}
            </AnimatePresence>
            {followFlash > 0 && (
              // keyed by the count, so each toggle replays the fade
              <motion.div
                key={followFlash}
                className={cn("pointer-events-none absolute inset-0", follow ? "bg-neutral-100" : "bg-neutral-400")}
                initial={{ opacity: 0.55 }}
                animate={{ opacity: 0 }}
                transition={{ duration: followFlashMs / 1000, ease: "easeOut" }}
              />
            )}
            <UserFocusIcon className={cn(buttonIcon(follow), iconSize)} weight="light" />
          </div>
        </Tip>
        {/* a frame for the press and `data-far`, so the rose itself is drawn once: see `CompassRose` */}
        <div
          className={cn(
            "group pointer-events-auto relative shrink-0 border border-neutral-400/25 bg-neutral-900/60 drop-shadow-[0_1px_3px_rgb(0_0_0/0.9)]",
            big && "cursor-pointer touch-none",
            playerButtonSize(big),
          )}
          {...(big ? farPress : undefined)}
          data-far={farLook || undefined}
        >
          <CompassRose ready={w.r3f != null} />
        </div>
        {/* last: right-most in the bar, bottom-most in a column */}
        <PlayerMenu
          buttonClass={cn(buttonClass, column ? "rounded-b-md" : "rounded-r-md")}
          iconClass={cn(buttonIcon(true), iconSize)}
        />
      </div>
    </div>
  );
}

/** The bar's options, each saved and highlighted whilst on: toggled in place, so the menu stays open */
function PlayerMenu({ buttonClass, iconClass }: { buttonClass: string; iconClass: string }) {
  const w = useContext(WorldContext);
  /** Each option is read afresh, so this redraws once one is toggled */
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const { roomLabelsShown } = getWorldStore(w.key).read();
  /** By label, alphabetically, jsh's among them */
  const builtIn: HudOption[] = [
    {
      label: "decor",
      title: "dynamic decor bounds and keys",
      on: w.debug?.decorShown ?? false,
      toggle: () => w.debug?.toggleDecor(),
    },
    { label: "grid", title: "floor grid", on: w.debug?.gridShown ?? false, toggle: () => w.debug?.toggleGrid() },
    {
      label: "navpaths",
      title: "agents' corners and moves still to come",
      on: w.debug?.navpaths?.shown ?? false,
      toggle: () => w.debug?.navpaths?.toggle(),
    },
    {
      label: "rooms",
      title: "room labels",
      on: roomLabelsShown,
      toggle: () => w.roomLabels?.setShown(!roomLabelsShown),
    },
    {
      label: "spots",
      title: "spots npcs might stand, coloured by sight",
      on: w.spots?.shown ?? false,
      toggle: () => w.spots?.toggle(),
    },
  ];
  const options = [...builtIn, ...[...(w.hud?.options.values() ?? [])].map((get) => get())].sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  const side = tipSideOf(w.hud?.getLayout() ?? "bar");
  /** Its button whilst open: opened by a click, so a drag of the bar begun on it opens nothing */
  const [anchor, setAnchor] = useState<null | HTMLDivElement>(null);
  return (
    <>
      <Tip content="options" side={side}>
        <div
          className={buttonClass}
          onClick={(e) => w.hud?.dragged !== true && setAnchor(anchor === null ? e.currentTarget : null)}
        >
          <GearSixIcon className={iconClass} weight="light" />
        </div>
      </Tip>
      <Menu.Root
        open={anchor !== null}
        // only a press outside or Escape closes it, never the pointer leaving. A press on its button is that button's
        onOpenChange={(open, { event, reason }) =>
          open ||
          (reason !== "outside-press" && reason !== "escape-key") ||
          anchor?.contains(event?.target as Node) === true ||
          setAnchor(null)
        }
        modal={false}
      >
        <Menu.Portal container={w.rootEl}>
          <Menu.Positioner anchor={anchor} side={side} sideOffset={6} className="z-50">
            <Menu.Popup className="pointer-events-auto select-none rounded-md border border-neutral-700 overflow-hidden bg-neutral-800/90 text-xs shadow-lg">
              {options.map(({ label, title, on, toggle }) => (
                <Tip key={label} content={title && withCode(title)} side={side}>
                  <Menu.CheckboxItem
                    className={cn(
                      "flex cursor-pointer items-center px-3 py-1 text-neutral-500 hover:bg-neutral-700 data-checked:text-amber-200",
                      w.touchDevice && "py-2 text-sm",
                    )}
                    checked={on}
                    closeOnClick={false}
                    onCheckedChange={() => {
                      toggle();
                      redraw();
                    }}
                  >
                    {label}
                  </Menu.CheckboxItem>
                </Tip>
              ))}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </>
  );
}

/** A player button, the fire button too: as big as the psi icon */
const playerButtonClass = (big: boolean) =>
  cn(
    "relative grid shrink-0 cursor-pointer touch-none place-items-center overflow-hidden border border-neutral-400/25 bg-neutral-900/60 hover:ring-1 hover:ring-yellow-200/25",
    playerButtonSize(big),
  );
const playerButtonSize = (big: boolean) => (big ? "size-10.5" : "size-12.5");
/** Where a tip opens off the hud, away from its edge: above a bar, inwards from a column */
const tipSideOf = (layout: string) => (layout === "bar" ? "top" : layout === "left" ? "right" : "left");

/** The player's buttons' group, and the fire button's own in a column: a faint border, padded as tall as a slot */
const playerGroupClass = (big: boolean, column: boolean) =>
  cn(
    "pointer-events-auto flex self-center rounded-md border border-neutral-400/10",
    // a slot's size less a button's, halved
    big ? (column ? "px-1 py-[3px]" : "px-1 py-[9px]") : column ? "p-[5px]" : "px-[5px] py-[11px]",
  );
/** A player button's icon size */
const playerIconSize = (big: boolean) => (big ? "size-5" : "size-6");
/** A slot's size. A column's are shorter, its icons as big as the bar's, 2px apart */
const slotSizeClass = (big: boolean, column: boolean) =>
  big
    ? column
      ? "h-11 w-12.5 [--hud-icon-base:60px]"
      : "h-15 w-12.5"
    : column
      ? "h-13 w-15 [--hud-icon-base:72px]"
      : "h-18 w-15";

/** A player button's icon: white whilst what it stands for is on, else grey */
const buttonIcon = (on: boolean) =>
  cn("relative drop-shadow-[0_1px_3px_rgb(0_0_0/0.9)]", on ? "text-white" : "text-neutral-500");

/**
 * The compass, button sized: the cardinal point nearest where `w` heads, and a marker on its rim where that point lies on screen.
 * Drawn once, and again once `ready`, i.e. r3f is up. A camera turn redraws it through `w.hud.syncCompass`, never a render
 */
const CompassRose = memo(function CompassRose({ ready }: { ready: boolean }) {
  const w = useContext(WorldContext);
  const { compassPoint = 0, wasdSkew = 0 } = w.view ?? {};
  return (
    <svg ref={(el) => void (w.hud.compassEl = el)} viewBox="-21 -21 42 42" className="size-full">
      <title>{`w heads ${compassLetters[compassPoint]}`}</title>
      <circle r={13} fill="none" strokeWidth={0.8} className="stroke-neutral-500/70" />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-white font-sans font-semibold text-[13px] transition-transform duration-300 group-data-far:scale-70"
      >
        {compassLetters[compassPoint]}
      </text>
      {/* where that point lies on screen */}
      <path
        d="M0 -17.5L3.5 -11.5L-3.5 -11.5Z"
        transform={`rotate(${(wasdSkew * 180) / Math.PI})`}
        className="fill-white"
      />
      {ready && <CompassFov />}
    </svg>
  );
});

/** The player's look over the compass: an arc of its circle, ±45° the way it runs on screen. A far look thickens it and turns it green. Turned per frame, never by a render */
function CompassFov() {
  const w = useContext(WorldContext);
  const ref = useRef<SVGPathElement>(null);
  useEffect(() => {
    let shown = "";
    const place = () => {
      const [player, theta] = [w.player?.get(), w.view.controls?.spherical.theta];
      if (player === undefined || theta === undefined) return;
      const bearing = w.player.look.far?.aim ?? w.player.farBearing(player.lookY);
      // as the rose's own marker: up the screen is the way the camera faces
      const at = `rotate(${((deltaAngle(bearing, theta) * 180) / Math.PI).toFixed(1)})`;
      if (at !== shown) ref.current?.setAttribute("transform", (shown = at));
    };
    place(); // at once: paused, no frame may come to place it
    return w.e.addFrameCallback(place);
  }, []);
  return (
    <path
      ref={ref}
      d="M-9.19 -9.19A13 13 0 0 1 9.19 -9.19"
      strokeLinecap="round"
      className="fill-none stroke-neutral-300 [stroke-width:0.8] transition-[stroke,stroke-width] duration-300 group-data-far:stroke-green-400 group-data-far:[stroke-width:2.4]"
    />
  );
}

/** A press's handlers: `onTap` on a click, else `onLong` once held `longPressMs`, which returns whether it took it. Then `onLongEnd` on letting go */
function useLongPress(onTap: () => void, onLong: () => boolean, onLongEnd?: () => void): Press {
  const w = useContext(WorldContext);
  const press = useRef({ timer: 0, long: false, took: false }).current;
  const release = () => {
    window.clearTimeout(press.timer);
    if (press.took) onLongEnd?.();
    press.took = false;
  };
  return {
    onClick: () => press.long === false && w.hud?.dragged !== true && onTap(),
    onPointerDown: () => {
      Object.assign(press, { long: false, took: false });
      press.timer = window.setTimeout(() => {
        press.long = true;
        press.took = w.hud?.dragged !== true && onLong(); // not a drag of the bar
      }, longPressMs);
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
}

type Press = Pick<React.DOMAttributes<Element>, "onClick" | "onPointerDown" | "onPointerUp" | "onPointerCancel">;

/** How many times `value` has changed since mount — `0` until the first, so nothing flashes on load */
function useChangeCount(value: unknown): number {
  const [count, setCount] = useState(0);
  const previous = useRef(value);

  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    setCount((x) => x + 1);
  }, [value]);

  return count;
}

const barClass = tw("pointer-events-none absolute inset-x-0 bottom-6 z-10 flex select-none px-2");
/** Only its slots and buttons take the pointer, so a press between them reaches the World */
const rowClass = tw("pointer-events-none relative mx-auto flex max-w-full");
/** A count at a slot's corner: keys held, spare rounds */
const countBadgeClass = tw(
  "absolute right-1 bottom-3 rounded bg-on-background p-0.5 text-xs font-bold leading-3 text-background",
);
/** Spare ammo's count, inverted beside its faint rounds */
const ammoBadgeClass = cn(countBadgeClass, "bg-background text-on-background");
/** Its slots, scrolled sideways once they outgrow a narrow World; padded, else the scroll clips a slot's ring */
const itemsClass = tw("pointer-events-none flex min-w-0 overflow-x-auto p-1 [scrollbar-width:none]");
/** The bar as a column on either side */
const columnBarClass = tw("pointer-events-none absolute top-0 z-10 select-none");
const columnClass = tw("pointer-events-none relative flex flex-col items-center");
const columnItemsClass = tw("pointer-events-none flex min-h-0 flex-col overflow-y-auto p-0 [scrollbar-width:none]");
/**
 * The hud-toasts: top centre, clear of the bar. Across the whole width, else a narrow World squeezes them.
 * Hidden until the World arrives, then faded in by the compositor, which a busy boot cannot stall.
 */
const keylessFlash: Keyframe[] = [
  { filter: "grayscale(1) brightness(1)" },
  { filter: "grayscale(1) brightness(1.5)" },
  { filter: "grayscale(1) brightness(1)" },
];

const noticesClass = tw(
  "pointer-events-none absolute inset-x-0 top-5 z-10 flex select-none flex-col items-center gap-1 whitespace-nowrap text-xs text-amber-200 transition-opacity duration-500",
);
/**
 * A kept hud-toast. `gone`, from a frame callback, fades and shrinks its contents and collapses its width, so the others
 * slide along. Inside motion's wrapper, which owns its own opacity and scale, and would take the frame callback's ref
 */
const followTip = "free / followed: f, follow.aim: hold f";

/** An arrow icon for arrow keys `codes`, two held a diagonal */
function arrowIconOf(codes: string[]): Icon {
  const has = (code: string) => (codes.includes(code) ? 1 : 0);
  const up = has("ArrowUp") - has("ArrowDown");
  const right = has("ArrowRight") - has("ArrowLeft");
  return arrowIcons[`${up},${right}`] ?? arrowIcons[keyArrows[codes[codes.length - 1]] ?? ""] ?? ArrowUpIcon;
}

const arrowIcons: Record<string, Icon> = {
  "1,0": ArrowUpIcon,
  "-1,0": ArrowDownIcon,
  "0,1": ArrowRightIcon,
  "0,-1": ArrowLeftIcon,
  "1,1": ArrowUpRightIcon,
  "1,-1": ArrowUpLeftIcon,
  "-1,1": ArrowDownRightIcon,
  "-1,-1": ArrowDownLeftIcon,
};
/** Opposites cancel: the latest stands alone */
const keyArrows: Record<string, string> = { ArrowUp: "1,0", ArrowDown: "-1,0", ArrowRight: "0,1", ArrowLeft: "0,-1" };

/** Pulses `el` slowly whilst `on`, in step with any other: follow.aim mode */
function pulse(el: Element, on: boolean) {
  const anim = el.getAnimations().find((a) => a.id === pulseId);
  if (on === (anim !== undefined)) return;
  if (anim !== undefined) return anim.cancel();
  const next = el.animate(pulseFrames, {
    id: pulseId,
    duration: 3000,
    iterations: Number.POSITIVE_INFINITY,
    easing: "ease-in-out",
  });
  next.startTime = 0;
}

const pulseId = "follow-aim-pulse";
const pulseFrames: Keyframe[] = [{ opacity: 1 }, { opacity: 0.3 }, { opacity: 1 }];

const keptClass = tw(
  "grid grid-cols-[1fr] transition-[grid-template-columns,margin] duration-300 [&.blocked]:text-neutral-400 [&.gone]:-mr-0.5 [&.gone]:grid-cols-[0fr] [&.gone>*]:px-0 [&.gone]:duration-600 [&.gone>*]:pointer-events-none [&.gone>*]:duration-600 [&.gone>*]:scale-75 [&.gone>*]:opacity-0 [&.latched>*]:opacity-50",
);
const keptInnerClass = tw(
  "group pointer-events-auto flex min-w-0 items-center gap-1 overflow-hidden rounded bg-neutral-900/90 py-0.5 pr-0.5 pl-2 transition-[opacity,scale] duration-300 has-[button.hidden]:pr-2",
);
/** A hud-toast's "x", or arrow */
const toastButtonClass = tw(
  "grid size-4 cursor-pointer place-items-center rounded-full border border-sky-300/50 bg-sky-950 text-sky-100 outline-none not-disabled:hover:border-red-400/70 not-disabled:hover:text-red-300 focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-default disabled:border-neutral-600 disabled:bg-neutral-800 disabled:text-neutral-500",
);
/** A jsh hud-toast's icon button, grey until lit */
const toastIconClass = tw(
  "grid size-4 cursor-pointer place-items-center rounded-full border border-neutral-500/60 text-neutral-400 outline-none hover:border-neutral-300 hover:text-neutral-200 focus-visible:ring-2 focus-visible:ring-sky-300",
);
/** A jsh hud-toast's icon button whilst lit, e.g. "on" */
const toastIconLitClass = tw(
  "border-green-400 bg-green-400/20 text-green-300 hover:border-green-300 hover:text-green-200",
);
/** A jsh hud-toast's icons by name, as jsh imports no React */
const toastIcons = { power: PowerIcon, close: XIcon, check: CheckIcon };
/** jsh's hud-toasts are green like a tty's text, with no box */
const jshToastClass = tw("pointer-events-auto flex items-center gap-1 py-0.5 pr-0.5 pl-2 text-green-400");
/** A hud-toast fades and scales in and out, the others sliding along: no sudden jumps */
const toastMotion = {
  layout: true,
  initial: { opacity: 0, scale: 0.8 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.8 },
  transition: { duration: 0.3 },
} as const;
/** The look's goes slower than it comes, as do its `gone` and its readout's: a quick drop reads as a jump */
const slowExit = { ...toastMotion.exit, transition: { duration: 0.6 } };
/** A distance as a device reads it out: a fixed width, so the hud-toast never changes length */
const readoutClass = tw(
  "box-content w-[5ch] overflow-hidden rounded-sm bg-black px-1 text-right font-mono text-[11px] text-lime-300 tabular-nums shadow-[inset_0_0_3px_rgb(0_0_0)] ring-1 ring-lime-900/70 transition-[width,padding,margin,opacity,scale,color,box-shadow] duration-300 [&.gone]:-ml-1 [&.gone]:w-0 [&.gone]:duration-600 [&.gone]:scale-75 [&.gone]:px-0 [&.gone]:opacity-0 [&.out]:text-neutral-500 [&.out]:ring-neutral-700 [&.steer]:text-sky-300 [&.steer]:ring-sky-900/70",
);

/** How fast a readout's number eases to the one it reads, per second */
const readoutRate = 6;

/** Writes `metres` into a readout, hidden without one. Only on a change: it runs each frame */
function setReadout(el: null | HTMLElement, metres: null | number) {
  if (el === null) return;
  el.classList.toggle("gone", metres === null);
  if (metres === null) return; // its last number kept, as it fades and narrows
  const text = `${Math.min(metres, 99.9).toFixed(1)}m`;
  if (el.textContent !== text) el.textContent = text;
}

/** Each icon's size, as a fraction of its slot's height (else `--hud-icon-base`): alike, bar art that fills its square */
const iconScale: Record<"psi" | "keychain" | ItemKind, number> = {
  psi: 0.7,
  phaser: 0.7,
  pistol: 0.7,
  smg: 0.7,
  shotgun: 0.7,
  rifle: 0.7,
  lightning: 0.7,
  ammo: 0.55,
  keychain: 0.7,
  book: 0.6,
  box: 0.7,
  "box-case": 0.7,
  "box-crate": 0.7,
  "box-tote": 0.7,
  keycard: 0.58,
};
const iconStyle = (kind: keyof typeof iconScale) => ({
  height: `calc(var(--hud-icon-base, 100%) * ${iconScale[kind]})`,
});

/** The shadow is each icon's own */
const iconShadow = "drop-shadow-[0_1px_3px_rgb(0_0_0/0.9)]";
const iconClass = cn("aspect-square", iconShadow);

/** The empty gun slot's icon, and its darker dashes */
const [noGunGrey, noGunDash] = ["#474d55", "#33383e"];

/** No gun carried: the slot itself, dashed and empty, a flat pistol in it */
const NoGunIcon = memo(function NoGunIcon() {
  return (
    <svg className={iconClass} style={iconStyle("phaser")} viewBox="0 0 64 64" aria-label="no gun">
      <rect
        x="6"
        y="6"
        width="52"
        height="52"
        rx="8"
        fill="none"
        stroke={noGunDash}
        strokeWidth="2.5"
        strokeDasharray="6 5"
      />
      {/* a pistol side on, flat, its muzzle right: the slide, the grip under its back raked back, a trigger guard */}
      <g transform="translate(32 34) scale(0.75) translate(-31 -34.5)">
        <path d="M17 24h30v7H28l-4 14h-9l4-14h-2z" fill={noGunGrey} />
        <path d="M28 31v3q0 3 4 3h1v-6" fill="none" stroke={noGunGrey} strokeWidth="1.8" />
      </g>
    </svg>
  );
});

/** A kind of spare ammo, as a few of its rounds stood side by side, each part shaded as a cylinder */
const AmmoIcon = memo(function AmmoIcon({ ammo }: { ammo: AmmoKind }) {
  const { xs, w } = ammoLayout[ammo];
  const rounds = xs.map((x) => ({ x, parts: roundParts(ammo, x, w) }));
  return (
    <svg
      className={cn(iconClass, "opacity-70")}
      style={iconStyle("ammo")}
      viewBox="0 0 64 64"
      aria-label={`${ammo} ammo`}
    >
      {/* stroked thick beneath, as a gun's icon is: a light outline round the whole */}
      {rounds.map(({ parts }, i) =>
        parts.map(({ d }, j) => (
          <path
            key={`outline-${i}-${j}`}
            d={d}
            fill="none"
            stroke={gunIconConfig.outline}
            strokeWidth={gunIconConfig.outlineWidth}
            strokeLinejoin="round"
          />
        )),
      )}
      {rounds.map(({ x, parts }, i) =>
        parts.map(({ d, fill: [base, light, dark] }, j) => {
          const id = `hud-ammo-${ammo.replace(/\W/g, "")}-${i}-${j}`;
          return (
            <g key={id}>
              <clipPath id={id}>
                <path d={d} />
              </clipPath>
              <path d={d} fill={base} />
              <g clipPath={`url(#${id})`}>
                <rect x={x + w * 0.14} y="0" width={w * 0.2} height="64" fill={light} />
                <rect x={x + w * 0.74} y="0" width={w * 0.26} height="64" fill={dark} />
              </g>
              <path d={d} fill="none" stroke={gunColors.iconEdge} strokeWidth={gunIconConfig.edgeWidth} />
            </g>
          );
        }),
      )}
    </svg>
  );
});

/** A round's parts from its foot up, as paths: a rim, its case or hull, a shoulder and neck, its bullet or crimp */
function roundParts(ammo: AmmoKind, x: number, w: number): { d: string; fill: readonly string[] }[] {
  const [r, cx, foot] = [x + w, x + w / 2, ammoFoot];
  const rect = (x0: number, y0: number, x1: number, y1: number) => `M${x0} ${y1}V${y0}H${x1}V${y1}Z`;
  const rim = { d: rect(x - 0.8, foot - 3, r + 0.8, foot), fill: ammoTones.brassDark };
  if (ammo === "9mm")
    return [
      { d: rect(x, foot - 18, r, foot - 3), fill: ammoTones.brass },
      rim,
      {
        d: `M${x} ${foot - 18}V${foot - 23}Q${x} ${foot - 30} ${cx} ${foot - 31}Q${r} ${foot - 30} ${r} ${foot - 23}V${foot - 18}Z`,
        fill: ammoTones.copper,
      },
    ];
  if (ammo === ".45") {
    const [nx, nr] = [cx - w * 0.3, cx + w * 0.3];
    return [
      { d: rect(x, foot - 26, r, foot - 3), fill: ammoTones.brass },
      rim,
      {
        d: `M${x} ${foot - 26}L${nx} ${foot - 30}V${foot - 35}H${nr}V${foot - 30}L${r} ${foot - 26}Z`,
        fill: ammoTones.brass,
      },
      {
        d: `M${nx} ${foot - 35}C${nx} ${foot - 41} ${cx - 0.6} ${foot - 46} ${cx} ${foot - 47}C${cx + 0.6} ${foot - 46} ${nr} ${foot - 41} ${nr} ${foot - 35}Z`,
        fill: ammoTones.copper,
      },
    ];
  }
  if (ammo === "shell")
    return [
      { d: rect(x, foot - 11, r, foot - 3), fill: ammoTones.brass },
      rim,
      {
        d: `M${x} ${foot - 11}V${foot - 34}Q${x} ${foot - 38} ${x + 3} ${foot - 38}H${r - 3}Q${r} ${foot - 38} ${r} ${foot - 34}V${foot - 11}Z`,
        fill: ammoTones.hull,
      },
      // the crimp's folds, meeting at its top
      { d: `M${cx - 0.6} ${foot - 38}V${foot - 33}H${cx + 0.6}V${foot - 38}Z`, fill: ammoTones.hull },
    ];
  // a cell: its body, a pale label band with a glowing window, and the terminal on top
  return [
    {
      d: `M${x} ${foot}V${foot - 34}Q${x} ${foot - 36} ${x + 2} ${foot - 36}H${r - 2}Q${r} ${foot - 36} ${r} ${foot - 34}V${foot}Z`,
      fill: ammoTones.cell,
    },
    { d: rect(x, foot - 24, r, foot - 12), fill: ammoTones.label },
    { d: rect(cx - 2.5, foot - 21, cx + 2.5, foot - 15), fill: ammoTones.glow },
    { d: rect(cx - 3, foot - 39, cx + 3, foot - 36), fill: ammoTones.terminal },
  ];
}

const ItemIcon = memo(function ItemIcon({ kind }: { kind: ItemKind | "keychain" }) {
  return (
    <img
      className={cn(iconClass, "object-contain")}
      style={iconStyle(kind)}
      src={itemIconUrl[kind]}
      alt={kind}
      draggable={false}
    />
  );
});

/** Their gun's rounds and spares at the slot's corner, red when empty, and a bar filling whilst it reloads */
/** A gun slot's index: their first gun's `1`, apart from items, any other's negative */
const gunSlotOf = (i: number) => (i === 0 ? 1 : -i);

/** The gun `Guns` draws, by its kind, its boxes turned a little towards us (`gen-gun-icon`), and whilst `locked` its beam */
const GunIcon = memo(function GunIcon({
  armed,
  stowed,
  locked,
  dead,
  kind,
}: {
  armed: boolean;
  /** Put away: in its holster (`gunStowedIcons`) */
  stowed: boolean;
  locked: boolean;
  /** Deactivated: a padlock by its top right corner, e.g. by a shield of another frequency */
  dead: boolean;
  kind: GunIconKey;
}) {
  const {
    faces,
    beam: { from, to },
  } = gunIcons[kind];
  const shown = stowed ? gunStowedIcons[kind].faces : faces;
  const beam = `M${from.x} ${from.y} ${to.x} ${to.y}`;
  return (
    // shifted, as the gun's drawing spans x 0 to 52: centred, it lines up with psi and the keys
    <svg className={iconClass} style={iconStyle("phaser")} viewBox="-6 0 64 64" aria-label="phaser">
      <defs>
        <radialGradient id="hud-gun-glow">
          <stop offset="0" stopColor="#ff8a5c" stopOpacity="0.8" />
          <stop offset="1" stopColor="#ff8a5c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="hud-gun-beam" gradientUnits="userSpaceOnUse" x1={from.x} y1={from.y} x2={to.x} y2={to.y}>
          <stop offset="0" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="hud-gun-fade">
          <rect
            x={from.x - 4}
            y={from.y - 6}
            width={to.x - from.x + 6}
            height={to.y - from.y + 12}
            fill="url(#hud-gun-beam)"
          />
        </mask>
      </defs>
      <g strokeLinecap="round">
        {/* stroked thick beneath the faces, so only its outer edge shows: an outline round the whole */}
        {shown.map((face) => (
          <path
            key={`outline ${face.d}`}
            d={face.d}
            fill="none"
            stroke={gunIconConfig.outline}
            strokeWidth={gunIconConfig.outlineWidth}
            strokeLinejoin="round"
          />
        ))}
        {shown.map((face) => (
          <g key={face.d}>
            {/* one fill, else its own put away and drawn */}
            <path d={face.d} fill={"fill" in face ? face.fill : armed ? face.armed : face.off} />
            <path d={face.edges} fill="none" stroke={gunColors.iconEdge} strokeWidth={gunIconConfig.edgeWidth} />
          </g>
        ))}
      </g>
      {dead && <LockIcon x={41} y={3} size={18} weight="fill" color="#f87171" aria-label="deactivated" />}
      {armed === true && <circle cx={from.x - 2} cy={from.y - 1} r="8" fill="url(#hud-gun-glow)" />}
      {/* its beam fades in, and out towards the edge rather than ending in a dot */}
      <g
        mask="url(#hud-gun-fade)"
        className={cn("transition-opacity duration-300", locked ? "opacity-100" : "opacity-0")}
      >
        <path d={beam} stroke="#ff8a5c" strokeOpacity="0.45" strokeWidth="3.5" strokeLinecap="round" />
        <path d={beam} stroke="#ffd2bf" strokeWidth="1" strokeLinecap="round" />
      </g>
    </svg>
  );
});

/**
 * A brain seen from its left: a see-through solid, its neurons `firing` whilst psi is on.
 * The firing is html over a still svg: animating the svg itself repaints it every frame
 */
const BrainIcon = memo(function BrainIcon({ firing, paused }: { firing: boolean; paused: boolean }) {
  const animationPlayState = paused ? "paused" : "running";
  return (
    <div className="relative aspect-square" style={iconStyle("psi")} role="img" aria-label="psi">
      <svg className={cn("size-full", iconShadow)} viewBox="0 0 64 64" aria-hidden="true">
        <defs>
          <radialGradient id="hud-brain" cx="0.36" cy="0.26" r="0.85">
            <stop offset="0" stopColor="#f2f3f5" />
            <stop offset="0.45" stopColor="#a9adb5" />
            <stop offset="1" stopColor="#4d515a" />
          </radialGradient>
          <radialGradient id="hud-brain-far" cx="0.4" cy="0.2" r="0.9">
            <stop offset="0" stopColor="#8d9199" />
            <stop offset="1" stopColor="#3c4048" />
          </radialGradient>
        </defs>
        {/* stem, cerebellum, then the far hemisphere showing over the near one */}
        <g opacity={0.45}>
          <path d="M33 42c1 6 2 11 5 16h7c-3-5-4-10-4-16z" fill="url(#hud-brain-far)" />
          <ellipse cx="47" cy="45" rx="10" ry="6.5" fill="url(#hud-brain-far)" />
          <path d="M11 30C10 16 22 6 35 6c14 0 25 9 24 23-1 9-7 13-13 13" fill="url(#hud-brain-far)" />
          <path
            d="M7 34C5 21 16 10 31 10c15-1 27 9 26 23-1 8-7 12-14 12-4 2-9 1-13 0-7 2-20 1-23-11z"
            fill="url(#hud-brain)"
            stroke="#d9dde3"
            strokeOpacity="0.9"
            strokeWidth="0.9"
          />
        </g>
        <path
          d="M41 43c4-2 9-2 14 0M40 46.5c5-2 11-2 16 0M12 32c5-3 9-1 12-5s8-3 10-8M20 41c3-4 8-3 11-7s9-3 13-7M17 20c4 1 6-3 10-2s5-4 9-4M33 44c2-4 7-4 10-8s7-3 10-7M41 14c2 3 6 3 8 7s5 4 6 8M24 13c2 3 6 2 8 5M9 26c3 0 4-3 7-3"
          fill="none"
          stroke="#e6e9ee"
          strokeOpacity="0.35"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
      </svg>
      {/* axons, a pulse running down each in turn: fixed dots, as a moving one is repainted */}
      {firing === true &&
        brainPulses.map(([x, y, begin], i) => (
          <div
            key={i}
            className="hud-pulse"
            style={{ left: brainPct(x), top: brainPct(y), animationDelay: `${begin}s`, animationPlayState }}
          />
        ))}
      {brainNeurons.map(([cx, cy, begin], i) => (
        <div
          key={i}
          className={cn("hud-neuron", firing && "hud-neuron-firing")}
          style={{ left: brainPct(cx), top: brainPct(cy), animationDelay: `${begin}s`, animationPlayState }}
        />
      ))}
    </div>
  );
});

/** Of the icon's 64 unit square */
const brainPct = (units: number) => `${(units / 64) * 100}%`;

/** Seconds a pulse takes to run down its axon */
const brainPulseSecs = 1.6;

/** A quadratic curve: from, control, to */
type BrainCurve = [x0: number, y0: number, cx: number, cy: number, x1: number, y1: number];

/** `[curve, seconds in]`, each from one of `brainNeurons` to the next */
const brainAxons: [BrainCurve, number][] = [
  [[14, 30, 20, 22, 27, 21], 0],
  [[27, 21, 35, 15, 44, 19], 0.5],
  [[44, 19, 52, 24, 50, 33], 1],
  [[27, 21, 30, 30, 37, 34], 0.6],
  [[37, 34, 44, 38, 50, 33], 1.2],
  [[14, 30, 20, 38, 28, 39], 1.5],
  [[28, 39, 33, 38, 37, 34], 2],
];

/** `[x, y, seconds in]` of each step of a pulse, five to an axon */
const brainPulses = brainAxons.flatMap(([[x0, y0, cx, cy, x1, y1], begin]) =>
  [1, 2, 3, 4, 5].map((step): [number, number, number] => {
    const t = step / 6;
    return [
      (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t ** 2 * x1,
      (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t ** 2 * y1,
      begin + t * brainPulseSecs,
    ];
  }),
);

/** `[x, y, seconds in]`, lit as a pulse sets out or lands */
const brainNeurons: [number, number, number][] = [
  [14, 30, 0],
  [27, 21, 0.5],
  [44, 19, 1],
  [50, 33, 1.5],
  [37, 34, 1.2],
  [28, 39, 2],
];

/** Events which may change what a slot shows — those of an npc, only the player's */
const rerenderOn = new Set<JshCli.Event["key"]>([
  "disabled",
  "enabled",
  "set-player",
  "spawned",
  "removed-npcs",
  "npcs-restored",
  "net-changed",
  "npc-do",
]);

/** The hud-toast of the doable they are on, by its `meta.do` */
const doableWords: Partial<Record<string, string>> = { sit: "seated", lie: "lying", stand: "standing" };

/** The bar's height */
const hudBarHeight = 110;
/** How near the World's top the bar may be dragged: below the hud-toasts */
const noticesHeight = 68;
/** The space kept between the column and the menu's, and below the column */
const columnGap = 8;
/** A touch column slot's height, padded: the least the column's slots shrink to */
const columnSlotHeight = 56;
/** Where the column starts, before any drag: the menu's makes way */
const defaultColumnY = 180;
/** Compass points by `w.view.compassPoint` */
const compassLetters = ["N", "W", "S", "E"];
/** How long a press is held to count as long, e.g. before a slot's menu opens, or the follow button pans to the player */
const longPressMs = 500;
/** How long the follow button's flash takes to fade, when follow is turned on or off */
const followFlashMs = 550;
/** Half a pulse of the follow button, whilst a pan is under way */
const lookingAtPulseMs = 700;
/** How long the pulse takes to fade once the pan lands */
const lookingAtFadeMs = 400;

/** How long a brief hud-toast shows */
const noticeMs = 1500;

/** `keep`: the menu stays open once it is pressed */
type SlotMenuItem = { label: string; run(): void; keep?: boolean };

/** A hud-toast jsh added: its word, then its button, else its icon buttons. A "back" arrow leads */
function JshToast({ toast: { label, title, end, icon, external, buttons, on } }: { toast: HudToast }) {
  const w = useContext(WorldContext);
  /** Runs `act`. A key keeps its focus, its tooltip open on what changed. A click, or gone: the World's */
  const press =
    (act?: () => void) =>
    ({ currentTarget: button, detail }: React.MouseEvent<HTMLButtonElement>) => {
      act?.();
      w.hud.update();
      requestAnimationFrame(() => (detail === 0 && button.isConnected) || w.view.focus());
    };
  if (buttons !== undefined) {
    return (
      <div className={cn(jshToastClass, on ? "text-green-400" : "text-neutral-300")}>
        <Tip content={withCode(title)} side="bottom" keepOnPress>
          <span>{label}</span>
        </Tip>
        {buttons.map(({ icon, title, active, run }) => {
          const Icon = toastIcons[icon];
          return (
            <Tip key={icon} content={withCode(title)} side="bottom" keepOnPress>
              <button type="button" className={cn(toastIconClass, active && toastIconLitClass)} onClick={press(run)}>
                <Icon className="size-2.5" weight={active ? "fill" : "bold"} />
              </button>
            </Tip>
          );
        })}
      </div>
    );
  }
  return (
    <Tip content={withCode(title)} side="bottom" keepOnPress>
      <div
        className={cn(jshToastClass, icon === "back" && "flex-row-reverse pr-2 pl-0.5", external && "text-neutral-300")}
      >
        <span>{label}</span>
        <button type="button" disabled={end === undefined} className={toastButtonClass} onClick={press(end)}>
          {icon === "back" ? (
            <ArrowUUpLeftIcon className="size-3" weight="bold" />
          ) : (
            <XIcon className="size-3" weight="bold" />
          )}
        </button>
      </div>
    </Tip>
  );
}

/** `text` with each `` `span` `` as inline code */
function withCode(text: string) {
  return text.split("`").map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <code key={i} className="rounded bg-black px-1 font-mono text-green-400">
        {part}
      </code>
    ),
  );
}

/** The next of `list` after `value`, or with `back` the one before, else its first */
function cycle<T>(list: readonly T[], value: T, back = false): T {
  const i = list.indexOf(value);
  return list[i === -1 ? 0 : (i + (back ? list.length - 1 : 1)) % list.length];
}

const debugColors = [defaultLook.color, "#4cf", "lime", "magenta", "gold", "white"];

/** A hud-toast kept over the bar, its `end` the "x", greyed without one */
type Kept = { label: string; title: string; end?: () => void };

/** A hud-toast jsh adds, e.g. a bounded pick's (`addToast`): its word, then its "x", or an arrow. Its `title`'s backticks are code */
export type HudToast = {
  label: string;
  title: string;
  end?: () => void;
  icon?: "x" | "back";
  /** Grey, not a tty's green, as is one with `buttons` */
  external?: boolean;
  /** Icon buttons in place of the "x", e.g. `lockstep`'s */
  buttons?: HudToastButton[];
  /** With `buttons`: its label is green whilst on, else grey */
  on?: boolean;
};

/** An option jsh adds to the bar's options menu (`addOption`), e.g. `sidestep`: checked whilst `on` */
export type HudOption = { label: string; title: string; on: boolean; toggle(): void };

/** A jsh hud-toast's icon button, lit whilst `active`. Its `title`'s backticks are code */
export type HudToastButton = { icon: keyof typeof toastIcons; title: string; active?: boolean; run(): void };

/** A button of the shot debug's hud-toast */
const debugBadgeClass = tw(
  "cursor-pointer rounded border border-amber-300/50 bg-neutral-900 px-1.5 text-xs text-amber-200 opacity-100!",
);

type SlotOpts = {
  title: string;
  /** The key that presses it, after its name in the tooltip */
  hotkey?: string;
  had: boolean;
  active: boolean;
  /** What its "x" puts down, shown on hover — and whilst `active`, unless `plain` */
  drop?: string;
  /** Neither hover nor `active` tints it: its icon says it is on */
  plain?: true;
  /** What a right-click on it offers */
  menu?: SlotMenuItem[];
  /** What a long press does, by mouse or touch, in place of touch opening the menu */
  onLong?: () => void;
  className?: string;
  style?: React.CSSProperties;
};

export type State = {
  /** An option jsh adds to the bar's options menu, keyed, so a re-run replaces its own */
  addOption(key: string, get: () => HudOption): void;
  /** Keyed, so a re-run replaces its own */
  addToast(key: string, get: () => null | HudToast): void;
  barEl: null | HTMLDivElement;
  /** What is dragged: the row, or the column */
  colEl: null | HTMLDivElement;
  compassEl: null | SVGSVGElement;
  /** The bar is being dragged, so what ends on it is no press */
  dragged: boolean;
  /** The slots, scrolled once they outgrow the bar */
  itemsEl: null | HTMLDivElement;
  /** Around `itemsEl`: it carries `data-more-start` and `data-more-end` whilst there are items that way */
  itemsWrapEl: null | HTMLDivElement;
  /** Scrolls the items a slot `dir`, `-1` back or `1` on */
  scrollItems(dir: number): void;
  /** Marks `itemsWrapEl` where more items are scrolled out of view, so that edge fades with a caret */
  syncItemsScroll(): void;
  /** Whether the World misses some keys: its canvas lacks focus, e.g. a tty or button has it */
  keyless: boolean;
  syncKeyless(): void;
  /** The kept hud-toasts' row */
  keptEl: null | HTMLDivElement;
  /** Focuses the first kept hud-toast's button, unless one has focus already: Tab on the World */
  focusKept(): boolean;
  /** In a column, caps the slots so it fits, beside the menu's on the left. Run as either resizes */
  fitColumns(): void;
  /** How far up and down it may be dragged, as `y` offsets */
  getDragBounds(): { top: number; bottom: number };
  /** Along the bottom, or a column on either side: the debug "hud" select */
  getLayout(): HudLayout;
  /** Where it was last dragged to, in its layout */
  getSavedY(): number;
  /** Whether it is a column on either side */
  isColumn(): boolean;
  /** Debug: the player's phaser look, each field cycled by a press, overriding its item's meta */
  lookMenu(): SlotMenuItem[];
  /** In the left column, moves it or the menu's out of `moved`'s way */
  makeWay(moved: "hud" | "menu"): void;
  /** A right press on what offers no menu of its own is the World's, e.g. a look */
  passRightPress(e: React.PointerEvent): void;
  persistY(): void;
  /** The slot whose right-click menu shows, hung off its element */
  menu: null | { index: number; el: HTMLElement };
  pressTimer: number;
  /** The touch now ending opened the menu, so is no press */
  longPressed: boolean;
  /** The key of the carried item a press chose, a second press letting it go */
  selected: null | string;
  /** Its drag offset */
  y: MotionValue<number>;
  /** Puts an item of the player's at their feet: the slot's "x" */
  drop(name: string): void;
  /** What the bar says above itself, a moment: something of theirs was refused */
  notice: null | string;
  noticeTimer: number;
  say(notice: string): void;
  /** Redraws the compass from `w.view`, as the camera turns */
  syncCompass(): void;
  /** This tab saves the World, in place of another */
  takeOverSaves(): Promise<void>;
  /** What they carry, in slot order — their phaser has a slot of its own */
  getItems(): Geomorph.DecorDef[];
  /** The hud-toasts jsh added, keyed, on a line of their own */
  getToasts(): (HudToast & { key: string })[];
  /** The hud-toasts kept over the bar. A raised phaser strafes them too, which only lowering it ends */
  getKept(): Kept[];
  /** As a click on that slot, from `0`: psi, gun, keys, then items. Any other gun's is negative (`gunSlotOf`) */
  press(index: number): void;
  /** As a click on their `i`th gun's slot: another is drawn in its place, else as `e` */
  pressGun(i: number): void;
  /** Options jsh added to the bar's options menu, by key */
  options: Map<string, () => HudOption>;
  removeToast(key: string): void;
  /** Hud-toasts jsh added, by key: `null` hides one */
  toasts: Map<string, () => null | HudToast>;
  /** The follow's hud-toast: "follow.aim" whilst gaze mode steers them to the pointer, else "followed" */
  watchFollow(el: null | HTMLDivElement): undefined | (() => void);
  /** The one hud-toast of looking: "drawn" (or "aim") and the red dot's range whilst raised, else "focal" and the cap's reach. Its number eases between them */
  watchLook(el: null | HTMLDivElement): undefined | (() => void);
  /** The strafe hud-toast: half transparent whilst strafe mode is off but latched, a move key still held, else hidden whilst off. Greyed whilst sat or lain */
  watchStrafe(el: null | HTMLDivElement): undefined | (() => void);
};

const ammoOrder: AmmoKind[] = ["9mm", "shell", ".45", "cell"];
const ammoFoot = 55;
/** Where each kind's rounds stand, and how wide each is */
const ammoLayout: Record<AmmoKind, { xs: number[]; w: number }> = {
  "9mm": { xs: [16, 27.5, 39], w: 9 },
  shell: { xs: [16, 34], w: 14 },
  ".45": { xs: [18, 28, 38], w: 8 },
  cell: { xs: [15, 34], w: 15 },
};
/** Each material as base, light and dark: brass, copper, a shell's red hull, a cell's steel blue and its fittings */
const ammoTones = {
  brass: ["#c9a227", "#f0d47e", "#8c6d18"],
  brassDark: ["#a8861d", "#d6b75c", "#6f5512"],
  copper: ["#c27b45", "#eab07e", "#874d24"],
  hull: ["#b3392b", "#e2705f", "#76211a"],
  cell: ["#5f7696", "#93a9c6", "#3f5068"],
  label: ["#c9d2dc", "#eef2f6", "#97a3b0"],
  glow: ["#ff9a66", "#ffd0b3", "#d9683a"],
  terminal: ["#b8bec6", "#e6e9ec", "#7f868f"],
} as const;
