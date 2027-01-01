import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cn, Tip, tw } from "@npc-cli/util";
import {
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  FireIcon,
  HeartIcon,
  NavigationArrowIcon,
  SkullIcon,
  SlidersHorizontalIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import {
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { gunConfig } from "../const.env";
import { npcFxKinds } from "../const.npc";
import { gunKinds } from "../service/gun-model";
import { actionClass } from "../service/overlay";
import { dockZoomOf, menuItemClass, menuPopupClass } from "../service/pick-menu";
import CopyButton from "./CopyButton";
import Fold from "./Fold";
import { canReload, roundsOf } from "./gun-ammo";
import MenuPicker from "./MenuPicker";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { PickMenuTarget } from "./PickMenu";
import { dropdownContainer, isWorldPress } from "./pick-dropdown";
import SkinParts from "./SkinParts";
import type { State as WorldState } from "./World";
import { WorldContext } from "./world-context";

/** What a menu holds, by its target: the same floating or docked. `touch` renders the menu again */
export default function PickMenuRows({
  menuKey,
  target,
  touch,
}: {
  menuKey: string;
  target: PickMenuTarget;
  touch(): void;
}) {
  if ("npcKey" in target) return <NpcRows menuKey={menuKey} npcKey={target.npcKey} touch={touch} />;
  return (
    <>
      {"decorKey" in target && <DecorRows decorKey={target.decorKey} />}
      {target.gdKey !== undefined && <DoorRows gdKey={target.gdKey} touch={touch} />}
    </>
  );
}

/** `touch` renders their menu again, the change announced or not, e.g. a gift */
function NpcRows({ menuKey, npcKey, touch }: { menuKey: string; npcKey: string; touch(): void }) {
  const w = useContext(WorldContext);
  const { press, held } = useHeld(touch);
  const npc = w.n?.[npcKey];
  if (npc === undefined) return null;
  const hasGun = w.e.gunOf(npcKey) !== undefined;
  const { dead } = npc.anim;
  const { pickers } = w.pickMenu;
  /** Revive undoes any other condition */
  const normal = npc.anim.condition === "normal";
  /** Respawned where they are, so stood up at once */
  const respawn = () => {
    const near = w.npc.getClosestPoly(npc.point, 0.5);
    const at = near.success ? { x: near.position[0], y: near.position[2] } : npc.point;
    void w.npc.spawn({ npcKey, at }).catch(() => {});
  };
  const fxKind = fxKindOf(npc);
  return (
    <>
      {/* one row that never wraps: their room, any condition, and what to do to them */}
      <div className="flex items-center gap-1 self-stretch">
        <span className="min-w-0 flex-1 truncate px-1 text-white/50">{w.npc.npcToRoom.get(npcKey)?.grKey}</span>
        {!normal && (
          <span className="shrink-0 whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 text-white/70 italic">
            {npc.anim.condition}
          </span>
        )}
        {/* revive, kill and fire, as one */}
        <div className="flex shrink-0 overflow-hidden rounded border border-white/20">
          <TipButton
            tip="revive, held: respawn"
            side="left"
            aria-label="revive"
            disabled={normal}
            className={cn(actionClass, iconActionClass)}
            {...held(respawn)}
            onClick={() => press.long || (npc.revive(), touch())}
          >
            <HeartIcon className="size-3.5" />
          </TipButton>
          <TipButton
            tip="kill"
            side="left"
            disabled={dead}
            className={cn(actionClass, iconActionClass, "border-l")}
            onClick={() => (void npc.kill(), touch())}
          >
            <SkullIcon className="size-3.5" weight="duotone" />
          </TipButton>
          <FireButton npcKey={npcKey} disabled={!hasGun || dead} touch={touch} />
        </div>
        <TipButton tip="go to" className={toolClass} onClick={() => w.view.lookAtNpc(npcKey)}>
          <NavigationArrowIcon className="size-3.5" weight="bold" />
        </TipButton>
        <DeleteButton label="remove" onDelete={() => (w.e.removeNpcs(npcKey), w.r3f?.invalidate())} />
        <TipButton
          tip="pose, props, skin and guns"
          aria-expanded={pickers}
          className={cn(toolClass, pickers && "text-white")}
          onClick={() => w.pickMenu.togglePickers()}
        >
          <SlidersHorizontalIcon className="size-3.5" weight="bold" />
        </TipButton>
      </div>
      <div className="-mt-1 self-stretch">
        <Fold open={pickers} className="flex flex-col items-start gap-1 pt-1">
          <NpcPickers menuKey={menuKey} npc={npc} touch={touch} />
        </Fold>
      </div>
      <SkinParts
        menuKey={menuKey}
        npc={npc}
        onChange={touch}
        after={
          <MenuPicker
            menuKey={menuKey}
            value={fxKind}
            options={npcFxKinds.map((kind) => (kind === "none" ? { value: kind, label: "fx" } : kind))}
            // looks off until chosen
            className={cn("shrink-0", fxKind === "none" && "opacity-50")}
            onChange={(next) => {
              w.n[npcKey]?.setFx(next);
              w.r3f?.invalidate(); // shown even paused
              touch();
            }}
          />
        }
      />
    </>
  );
}

/** Their pose, props, skin, lowness and guns: nothing here is worked out until first unfolded */
function NpcPickers({ menuKey, npc, touch }: { menuKey: string; npc: Npc; touch(): void }) {
  const w = useContext(WorldContext);
  const npcKey = npc.key;
  const isPlayer = npcKey === w.player?.key;
  /** An item they carry or not, given or taken away */
  const itemBadge = (name: "psi" | (typeof gunKinds)[number]): Badge => {
    const had = w.e.hasItem(npcKey, name);
    return {
      label: name,
      title: `${had ? "take away" : "give"} ${name}`,
      on: had,
      toggle: () => (had ? w.e.revokeItem(npcKey, name) : w.e.giveItem(npcKey, name)),
    };
  };
  /** A gun given is drawn, so the last picked is in hand. Carried, its rounds show */
  const guns = gunKinds.map((kind): Badge => {
    const badge = itemBadge(kind);
    if (badge.on === true) return { ...badge, title: `${roundsLabel(w, npcKey, kind)} rounds: ${badge.title}` };
    return {
      ...badge,
      toggle() {
        if (w.e.giveItem(npcKey, kind) === false) return;
        const def = w.e.gunsOf(npcKey).find((gun) => gun.meta?.item === kind);
        const drawn = def !== undefined && w.e.act(npcKey, { type: "draw", gunKey: def.key }) === true;
        // already the one in hand, e.g. their only gun: out of its holster
        if (drawn === false && w.guns.isStowed(npcKey)) w.e.act(npcKey, { type: "unstow" });
      },
    };
  });
  const carried = gunKinds.filter((kind) => w.e.hasItem(npcKey, kind));
  const hasGun = w.e.gunOf(npcKey) !== undefined;
  /** The gun in hand's rounds, spares and reloading */
  const inHand = roundsOf(w, npcKey);
  /** Above their guns: reload, its spares in its tooltip, and more spares */
  const reloadRow = inHand !== null && (
    <div className="flex items-center gap-1 px-3 py-1">
      <Tip content={`${inHand.spare} spare ${inHand.ammo}`} side="right">
        <Button
          className={cn(actionClass, "border border-white/20 opacity-100 disabled:cursor-default disabled:opacity-40")}
          disabled={!canReload(w, npcKey)}
          onClick={() => (w.e.act(npcKey, { type: "reload" }), touch())}
        >
          reload
        </Button>
      </Tip>
      <Tip content={`give ${inHand.capacity} spare ${inHand.ammo}`} side="right">
        <Button
          className={cn(actionClass, "text-white/60 opacity-100 hover:text-white")}
          onClick={() => (w.e.act(npcKey, { type: "ammo", ammo: inHand.ammo, count: inHand.capacity }), touch())}
        >
          +{inHand.capacity}
        </Button>
      </Tip>
    </div>
  );
  const strafes = isPlayer ? w.player.strafe : npc.anim.strafe.always;
  const badges: Badge[] = [
    itemBadge("psi"),
    {
      label: "sight",
      title: "their gun's laser dot",
      on: hasGun && w.npcFocus.lasers.has(npcKey),
      disabled: !hasGun,
      hidden: isPlayer,
      toggle: () => w.npcFocus.setLaser(npcKey),
    },
    {
      label: "hurry",
      title: npc.anim.hurry ? "walk" : "run",
      on: npc.anim.hurry,
      toggle: () => w.e.act(npcKey, { type: "hurry", on: !npc.anim.hurry }),
    },
    {
      label: "strafe",
      title: strafes ? "face their way as they move" : "keep their facing as they move",
      on: strafes,
      toggle: () => w.e.act(npcKey, { type: "strafe", on: !strafes }),
    },
    {
      label: "breath",
      title: `${npc.anim.breath.on ? "stop" : "start"} breathing`,
      on: npc.anim.breath.on,
      toggle: () => npc.anim.setBreathing(!npc.anim.breath.on),
    },
    { label: "lit", on: npc.lit, hidden: isPlayer, toggle: () => w.e.setNpcLit(npc) },
    // the speech menu's added items e.g. picked
    ...w.speech.menuItems.map((item) => ({
      label: item.text,
      on: item.on?.(npcKey) ?? false,
      toggle: () => item.action(npcKey),
    })),
  ];
  /** The clip their pose plays, e.g. `brain_dead_breathe` for `breathe` */
  const played = npc.clips[npc.anim.pose]?.name ?? npc.anim.pose;

  return (
    <>
      {/* one row: their pose and props */}
      <div className="flex max-w-(--menu-w) items-center gap-1">
        <MenuPicker
          menuKey={menuKey}
          value={npc.anim.pose}
          options={sortedClipKeys(npc.clips)}
          title={played === npc.anim.pose ? "anim" : `anim: ${played}`}
          easesWidth
          className="min-w-0"
          onChange={(next) => {
            if (w.n[npcKey] === undefined) return;
            w.n[npcKey].anim.showClip(next);
            touch();
          }}
        />
        <BadgeMenu menuKey={menuKey} label="prop" className="shrink-0" badges={badges} touch={touch} />
      </div>
      {/* one row: their skin, how low they are, and their guns */}
      <div className="flex max-w-(--menu-w) items-center gap-1">
        <MenuPicker
          menuKey={menuKey}
          value={npc.skinKey ?? ""}
          options={w.npc.skin.entries.map((entry) => entry.key)}
          title="skin"
          // whatever the row leaves, so a change of skin never moves the rest
          className="min-w-0 flex-1 justify-between"
          onChange={(next) => {
            const amount = w.n[npcKey]?.fxAmount.value;
            w.n[npcKey]?.setSkin(next);
            w.n[npcKey]?.setFx(fxKindOf(npc), amount); // the fx picked stays
            w.view.forceUpdate(); // shown even paused
            touch();
          }}
        />
        <MenuPicker
          menuKey={menuKey}
          value={lownessOf(npc.anim)}
          options={[...lownesses]}
          title="stand, crouch or crawl"
          className="shrink-0"
          onChange={(next) => {
            const anim = w.n[npcKey]?.anim;
            if (anim !== undefined) setLowness(anim, next);
            touch();
          }}
        />
        <BadgeMenu
          menuKey={menuKey}
          label={carried.length === 0 ? "guns" : carried.join(" ")}
          title={inHand === null ? undefined : `${inHand.kind} ${roundsLabel(w, npcKey, inHand.kind)} rounds`}
          dim={carried.length === 0}
          header={reloadRow}
          badges={guns}
          touch={touch}
        />
      </div>
    </>
  );
}

/** Badges that toggle under `label`, the popup kept open for them, e.g. their props or guns */
function BadgeMenu({
  menuKey,
  label,
  dim,
  className,
  title,
  header,
  badges,
  touch,
}: {
  menuKey: string;
  label: string;
  title?: string;
  dim?: boolean;
  className?: string;
  /** Above the badges, set apart by a line */
  header?: ReactNode;
  badges: Badge[];
  touch(): void;
}) {
  const w = useContext(WorldContext);
  const [open, setOpen] = useState(false);
  const { press, held } = useHeld(touch);
  const { docked } = w.pickMenu;
  const item = ({ label, title, on, disabled, hidden, toggle, onLong }: Badge) =>
    hidden !== true && (
      <Tip key={label} content={title} side="right">
        {on === undefined ? (
          <BaseMenu.Item
            className={menuItemClass}
            disabled={disabled}
            closeOnClick={false}
            {...held(onLong)}
            onClick={() => press.long || (toggle(), touch())}
          >
            {label}
          </BaseMenu.Item>
        ) : (
          <BaseMenu.CheckboxItem
            className={cn(menuItemClass, "text-white/50 data-checked:text-amber-200")}
            checked={on}
            disabled={disabled}
            closeOnClick={false}
            onCheckedChange={() => (toggle(), touch())}
          >
            {label}
          </BaseMenu.CheckboxItem>
        )}
      </Tip>
    );
  return (
    <BaseMenu.Root
      modal={false}
      open={open}
      onOpenChange={(next, details) => (next === false && isWorldPress(w, details)) || setOpen(next)}
    >
      <Tip content={open ? undefined : title}>
        <BaseMenu.Trigger
          className={cn(
            actionClass,
            "flex min-w-0 items-center gap-1 border border-white/20 opacity-100",
            dim === true && "text-white/50",
            className,
          )}
        >
          <span className="truncate">{label}</span>
          <CaretDownIcon className="size-3 shrink-0 text-white/50" />
        </BaseMenu.Trigger>
      </Tip>
      <BaseMenu.Portal container={dropdownContainer(w, menuKey)}>
        <BaseMenu.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
          <BaseMenu.Popup style={{ zoom: docked ? dockZoomOf(w.touchDevice) : undefined }} className={menuPopupClass}>
            {header && (
              <>
                {header}
                <BaseMenu.Separator className="my-1 border-t border-white/20" />
              </>
            )}
            {badges.map(item)}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** Their `kind` of gun's rounds of its capacity, e.g. `4/5`: blank if they carry none */
function roundsLabel(w: WorldState, npcKey: string, kind: (typeof gunKinds)[number]) {
  const def = w.e.gunsOf(npcKey).find((gun) => gun.meta?.item === kind);
  if (def === undefined) return "";
  const { capacity } = gunConfig[kind];
  return `${typeof def.meta?.rounds === "number" ? Math.round(def.meta.rounds) : capacity}/${capacity}`;
}

/** Fires as it is pressed, and on until let go, whatever their gun */
function FireButton({ npcKey, disabled, touch }: { npcKey: string; disabled: boolean; touch(): void }) {
  const w = useContext(WorldContext);
  const press = useRef<FirePress>({ down: false });
  const release = () => void (press.current.down = false);
  const pull = (down: boolean) => {
    release(); // another finger's
    press.current = { down };
    fireWhilst(w, npcKey, press.current);
    touch();
  };
  useEffect(() => release, [npcKey]);
  return (
    <TipButton
      tip="fire, held: keep firing"
      side="left"
      aria-label="fire"
      disabled={disabled}
      className={cn(actionClass, iconActionClass, "touch-none select-none border-l")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId); // so a finger may stray off it
        pull(true);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onClick={(e) => e.detail === 0 && pull(false)} // by keyboard: a pointer has fired already
    >
      <FireIcon className="size-3.5" weight="duotone" />
    </TipButton>
  );
}

/** Fires once, raised first if lowered, then on whilst `press.down`. Gives up if not raised within `raiseTries`, or empty */
function fireWhilst(w: WorldState, npcKey: string, press: FirePress, tries = raiseTries) {
  const npc = w.n[npcKey];
  if (npc === undefined || npc.anim.dead || w.e.gunOf(npcKey) === undefined) return;
  // a shot may end their targeting, so it is begun again
  if (w.guns.isRaised(npcKey) === false || w.npcFocus.guns.has(npcKey) === false) {
    const drawnIn = w.guns.isDrawnIn(npcKey);
    if (drawnIn ? press.down === false : tries <= 0) return;
    w.npcFocus.target(npcKey); // raises it
    return void w.e.after(raisePollSecs, () => fireWhilst(w, npcKey, press, drawnIn ? tries : tries - 1));
  }
  if (w.e.act(npcKey, { type: "fire", once: true }) === false) {
    const why = w.player.is(npcKey) ? w.player.sayNoShot() : w.guns.whyNoShot(npcKey);
    if (why !== "blocked") return;
  }
  const { everySecs } = gunConfig[w.guns.lookOf(npcKey).kind];
  w.e.after(everySecs || heldShotSecs, () => press.down && fireWhilst(w, npcKey, press));
}

/** A press of the fire button: `down` until let go */
type FirePress = { down: boolean };

/** A press held `longPressMs` runs `onLong` in place of a click, which checks `press.long` */
function useHeld(touch: () => void) {
  const press = useRef({ timer: 0, long: false }).current;
  const release = () => window.clearTimeout(press.timer);
  const held = (onLong?: () => void) =>
    onLong && {
      onPointerDown: () => {
        press.long = false;
        press.timer = window.setTimeout(() => ((press.long = true), onLong(), touch()), longPressMs);
      },
      onPointerUp: release,
      onPointerLeave: release,
      onPointerCancel: release,
    };
  return { press, held };
}

/** Static decor shows what it is. Runtime decor may also be shown or hidden, or deleted */
function DecorRows({ decorKey }: { decorKey: string }) {
  const w = useContext(WorldContext);
  const [pageId, setPageId] = useState(0);
  const d = w.decor.byKey[decorKey];
  if (d === undefined) return null;
  const def = w.decor.runtime.defByKey[decorKey];
  const { img, grKey } = d.meta;
  const pages = toPages(
    Object.entries({ type: d.type, ...(typeof img === "string" && { img }), ...d.meta })
      .filter(([k, v]) => v !== undefined && hiddenMeta.has(k) === false)
      .map(([k, v]) => ({ k, text: typeof v === "string" ? v : JSON.stringify(v) })),
  );
  const at = Math.min(pageId, pages.length - 1); // its meta may shrink

  return (
    <>
      {/* one row that never wraps: its room, and what to do to it */}
      <div className="flex items-center gap-1 self-stretch">
        <span className="min-w-0 flex-1 truncate px-1 text-white/50">{String(grKey ?? "no room")}</span>
        {pages.length > 1 && (
          <div className="flex shrink-0 items-center text-white/50">
            <TipButton tip="previous page" className={toolClass} onClick={() => setPageId((at || pages.length) - 1)}>
              <CaretLeftIcon className="size-3.5" weight="bold" />
            </TipButton>
            {at + 1}/{pages.length}
            <TipButton tip="next page" className={toolClass} onClick={() => setPageId((at + 1) % pages.length)}>
              <CaretRightIcon className="size-3.5" weight="bold" />
            </TipButton>
          </div>
        )}
        {def !== undefined && def.type !== "quad" && (
          <Toggle
            on={def.meta?.shown === true}
            onClick={() => void w.decor.create({ ...def, meta: { ...def.meta, shown: def.meta?.shown !== true } })}
          >
            shown
          </Toggle>
        )}
        <CopyButton label="copy decorKey" text={decorKey} />
        {def !== undefined && <DeleteButton onDelete={() => w.decor.remove(decorKey)} />}
      </div>
      {/* a page of its meta, as many to a row as fit, bar the long. A press copies the value */}
      <div className="grid w-(--menu-w) max-w-full grid-flow-dense grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-px overflow-hidden rounded border border-white/15 bg-white/10">
        {pages[at].map(({ k, text }) => (
          <CopyButton
            key={k}
            label={`copy ${k}`}
            text={text}
            className={cn("gap-2 rounded-none bg-black/80 px-1.5", isLong(k, text) && "col-span-full")}
          >
            <span className="shrink-0">{k}</span>
            <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere text-right text-white/90">{text}</span>
          </CopyButton>
        ))}
      </div>
    </>
  );
}

function DoorRows({ gdKey, touch }: { gdKey: Geomorph.GmDoorKey; touch(): void }) {
  const w = useContext(WorldContext);
  const door = w.door.byKey[gdKey];
  if (door === undefined) return null;
  /** A game master's press: keyless, through `act` so lockstep records it */
  const doorAct = (op: Extract<JshCli.NpcAction, { type: "door" }>["op"]) =>
    void w.e.act(null, { type: "door", gdKey, op, keyless: true });
  const rows: [string, boolean, () => void][] = [
    ["open", door.open, () => doorAct(door.open ? "close" : "open")],
    ["held", door.held, () => doorAct(door.held ? "letGo" : "hold")],
    ["locked", door.locked, () => doorAct("toggleLock")],
    ["auto", door.auto, () => w.door.setFlag(door, "auto", !door.auto)],
    ["proximity", door.proximity, () => w.door.setFlag(door, "proximity", !door.proximity)],
  ];

  return (
    <div className="flex w-(--menu-w) max-w-full flex-wrap items-center gap-1">
      {door.sealed === true && <span className="px-1 text-white/50">sealed</span>}
      {rows.map(([text, on, fn]) => (
        <Toggle key={text} className="grow text-center" on={on} disabled={door.sealed} onClick={() => (fn(), touch())}>
          {text}
        </Toggle>
      ))}
    </div>
  );
}

/** A menu's button, out of the tab order: the menu takes the focus */
export function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement> }) {
  return <button type="button" tabIndex={-1} {...props} />;
}

/** A menu's button with a tooltip, which names it unless `aria-label` does */
export function TipButton({
  tip,
  side,
  ...props
}: ComponentProps<typeof Button> & { tip: string; side?: ComponentProps<typeof Tip>["side"] }) {
  return (
    <Tip content={tip} side={side}>
      <Button aria-label={tip} {...props} />
    </Tip>
  );
}

/** A menu's button: amber whilst `on`, dim whilst off, plain if neither */
function Toggle({ on, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return (
    <Button
      className={cn(
        actionClass,
        "border border-white/25 bg-white/10 px-2 opacity-100 hover:bg-white/20 disabled:pointer-events-none disabled:opacity-40",
        on === true && "border-amber-300/60 bg-amber-300/15 text-amber-200 hover:bg-amber-300/25",
        className,
      )}
      {...props}
    />
  );
}

/** A trash can deleting on a second press, made within `confirmMs`. Grey, it is red between them */
export function DeleteButton({ label = "delete", onDelete }: { label?: string; onDelete(): void }) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (confirming === false) return;
    const timeoutId = window.setTimeout(() => setConfirming(false), confirmMs);
    return () => window.clearTimeout(timeoutId);
  }, [confirming]);

  return (
    <TipButton
      tip={label}
      className={cn(toolClass, confirming && "text-red-400 hover:text-red-400")}
      onClick={() => (confirming ? onDelete() : setConfirming(true))}
    >
      <TrashIcon className="size-3.5" weight="bold" />
    </TipButton>
  );
}

/** The most characters of a name and value which share a row with another */
const pairChars = 11;
const isLong = (k: string, text: string) => k.length + text.length > pairChars;

/** How much meta a page holds: four rows of two, a long one counting as two */
const pageSize = 8;

/** Splits meta into pages, at least one */
function toPages(meta: { k: string; text: string }[]) {
  const pages: (typeof meta)[] = [[]];
  let used = 0;
  for (const item of meta) {
    const size = isLong(item.k, item.text) ? 2 : 1;
    if (used + size > pageSize) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(item);
    used += size;
  }
  return pages;
}

/** Meta shown elsewhere, or only of use within */
const hiddenMeta = new Set([
  ...["decor", "decorKey", "decorId", "gmId", "roomId", "grKey", "gridMin", "gridMax"],
  ...["point", "rect", "circle", "quad"],
]);
/** Milliseconds within which a delete is pressed again */
const confirmMs = 3000;

/** How low they are, as the menu's picker shows it: crawling once they want to */
function lownessOf(anim: Npc["anim"]): Lowness {
  if (anim.crawling === true || anim.crawl.pending === true) return "crawl";
  return lownesses[anim.crouchLevel];
}

/** Sets how low they are */
function setLowness(anim: Npc["anim"], next: Lowness) {
  if (next === "crawl") return anim.setCrawlPending(true);
  anim.setCrawlPending(false);
  anim.requestCrouch(lownesses.indexOf(next) as 0 | 1 | 2);
}

const lownesses = ["stand", "half", "crouch", "crawl"] as const;
type Lowness = (typeof lownesses)[number];

/** The clip keys of an npc's set, sorted, kept until the set changes */
function sortedClipKeys(clips: Record<AnimationClipKey, unknown>) {
  const cached = sortedClipKeysCache.get(clips);
  if (cached !== undefined) return cached;
  const sorted = (Object.keys(clips) as AnimationClipKey[]).sort();
  sortedClipKeysCache.set(clips, sorted);
  return sorted;
}
const fxKindOf = (npc: Npc) => npcFxKinds[npc.fxKind?.value ?? 0] ?? "none";

const sortedClipKeysCache = new WeakMap<object, AnimationClipKey[]>();

/** An action, or a badge if `on` is given */
type Badge = {
  label: string;
  title?: string;
  on?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  toggle(): void;
  onLong?(): void;
};

/** Game seconds between checks that a gun is raised, and how many before giving up */
const raisePollSecs = 0.05;
const raiseTries = 40;
/** Seconds between shots of a held fire button, for a gun that fires singly */
const heldShotSecs = 0.5;

/** Milliseconds an action is held for its `onLong` */
const longPressMs = 500;

/** An icon button in a group of them, as tall as a picker */
const iconActionClass = tw(
  "flex shrink-0 items-center rounded-none border-white/20 px-1.5 py-[3px] opacity-100 disabled:cursor-default disabled:opacity-40",
);

/** A small icon button beside a label */
const toolClass = cn(actionClass, "flex items-center px-1 py-1 text-white/50 opacity-100 hover:text-white/80");
