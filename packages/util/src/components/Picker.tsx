import { Select } from "@base-ui/react/select";
import { CaretDownIcon } from "@phosphor-icons/react";
import {
  type ComponentProps,
  memo,
  type ReactNode,
  type SyntheticEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../service/tailwind-cn";
import { Tip } from "./Tip";

/** One of `options`, chosen from a base-ui `Select` — as wide as what is chosen, and no wider */
export function Picker<T extends string>(props: {
  value: T;
  options: readonly (T | { value: T; label: string })[];
  onChange(value: T): void;
  disabled?: boolean;
  /** Only its chevron opens it, so what is chosen is shown elsewhere */
  chevronOnly?: boolean;
  /** The trigger shows this alone, in place of the label and chevron, e.g. an icon */
  shown?(value: T): ReactNode;
  /** An icon before an option */
  optionIcon?(value: T): ReactNode;
  /** Above the options, kept in view as they scroll, e.g. filters. Its presses choose nothing */
  header?: ReactNode;
  /** Whether it stays open though `details` would close it, e.g. as one is chosen, so several may be tried. One held closes it */
  staysOpen?(details: PickerCloseDetails): boolean;
  /** Where the popup is mounted, found as it opens. The page's body by default */
  container?(): HTMLElement | null;
  /** The popup is not placed again as its trigger moves, e.g. its `container` moves both */
  movesWithContainer?: boolean;
  popupZoom?: number;
  /** Its width eases as another is chosen */
  easesWidth?: boolean;
  title?: string;
  /** Where `title` shows, `top` by default */
  titleSide?: ComponentProps<typeof Tip>["side"];
  className?: string;
  /** The popup is portalled out of its panel, whose theme it takes by this class */
  popupClassName: string;
}) {
  const options = props.options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const label = options.find((o) => o.value === props.value)?.label ?? props.value;
  const [open, setOpen] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  /** An option held: chosen, then closed whatever `staysOpen` says */
  const onHold = useCallback((value: T) => {
    latest.current.onChange(value);
    setOpen(false);
  }, []);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const eased = useRef<{ width: number; anim?: Animation }>(null);
  useLayoutEffect(() => {
    const { current: el } = triggerRef;
    if (!props.easesWidth || el === null) return;
    const widthNow = () => Number.parseFloat(getComputedStyle(el).width);
    const last = eased.current;
    const from = last?.anim?.playState === "running" ? widthNow() : last?.width;
    last?.anim?.cancel();
    const width = widthNow();
    const frames = [{ width: `${from}px` }, { width: `${width}px` }];
    const eases = from !== undefined && from !== width;
    eased.current = { width, anim: eases ? el.animate(frames, { duration: 200, easing: "ease-out" }) : undefined };
  }, [label]);

  return (
    <Select.Root
      open={open}
      modal={false} // the press closing it also reaches what is under it
      onOpenChange={(next, details) => (next === false && props.staysOpen?.(details)) || setOpen(next)}
      value={props.value}
      disabled={props.disabled}
      onValueChange={(v) => props.onChange(v as T)}
    >
      <Tip content={props.title} side={props.titleSide}>
        <Select.Trigger
          ref={triggerRef}
          className={cn(
            "flex items-center gap-1 w-fit max-w-full min-w-0 px-1 py-0.5 rounded border border-zinc-800 bg-zinc-900",
            "text-zinc-300 outline-none cursor-pointer hover:bg-zinc-800 focus-visible:border-zinc-600",
            "data-disabled:opacity-50 data-disabled:cursor-default",
            props.className,
          )}
        >
          {props.shown ? (
            props.shown(props.value)
          ) : (
            <>
              {!props.chevronOnly && <span className="truncate">{label}</span>}
              <CaretDownIcon className="size-3 shrink-0 text-zinc-500" />
            </>
          )}
        </Select.Trigger>
      </Tip>
      <Select.Portal container={props.container?.()}>
        <Select.Positioner
          className="z-50"
          sideOffset={4}
          align="start"
          alignItemWithTrigger={false}
          disableAnchorTracking={props.movesWithContainer}
        >
          <Select.Popup
            style={{ zoom: props.popupZoom, maxWidth: `calc(var(--available-width) / ${props.popupZoom ?? 1})` }}
            className={cn(
              props.popupClassName,
              "bg-zinc-800 border border-zinc-700 rounded shadow-lg py-1 max-h-60 overflow-auto text-xs text-zinc-300",
            )}
          >
            {props.header !== undefined && (
              <div
                className="sticky -top-1 z-1 -mt-1 mb-1 bg-inherit"
                onPointerDown={stopPropagation}
                onPointerUp={stopPropagation}
                onMouseUp={stopPropagation}
              >
                {props.header}
              </div>
            )}
            {options.map(({ value, label }) => (
              <Option
                key={value}
                value={value}
                label={label}
                chosen={value === props.value}
                icon={props.optionIcon}
                onHold={props.staysOpen && onHold}
              />
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

type OptionProps<T extends string> = {
  value: T;
  label: string;
  chosen: boolean;
  icon?(value: T): ReactNode;
  onHold?(value: T): void;
};

/** An option, rendered again only if it changes: a list may be long, and open as its picker changes */
const Option = memo(function Option<T extends string>({ value, label, chosen, icon, onHold }: OptionProps<T>) {
  /** The timer of a long press, else "fired", so the lift ending it chooses nothing */
  const press = useRef<number | "fired">(0);
  const endPress = () => press.current !== "fired" && window.clearTimeout(press.current);
  const pressProps = onHold && {
    onPointerDown: () => {
      press.current = window.setTimeout(() => {
        press.current = "fired";
        navigator.vibrate?.(10);
        onHold(value);
      }, longPressMs);
    },
    onPointerUp: endPress,
    onPointerCancel: endPress, // e.g. the list scrolled
    onPointerLeave: endPress,
    onClick: (e: { preventBaseUIHandler(): void }) => {
      if (press.current === "fired") (press.current = 0), e.preventBaseUIHandler();
    },
  };
  return (
    <Select.Item
      value={value}
      className={cn(
        "flex items-center gap-1.5 px-3 py-1 cursor-pointer outline-none select-none [-webkit-touch-callout:none] data-highlighted:bg-zinc-700",
        chosen && "text-zinc-100", // `data-selected` keeps the last one too, until shut
      )}
      {...pressProps}
    >
      {icon?.(value)}
      <Select.ItemText className="min-w-0 wrap-anywhere">{label}</Select.ItemText>
    </Select.Item>
  );
}) as <T extends string>(props: OptionProps<T>) => ReactNode;

/** Why it would close, and the event behind it */
export type PickerCloseDetails = Select.Root.ChangeEventDetails;

const stopPropagation = (e: SyntheticEvent) => e.stopPropagation();

/** How long an option is pressed for its long press */
const longPressMs = 500;
