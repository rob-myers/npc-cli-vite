import { cn, Tip } from "@npc-cli/util";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { actionClass } from "../service/overlay";

/** Copies `text`, ticked for a moment once it has: an icon whose tooltip is `text`, else `children` */
export default function CopyButton({
  label,
  text,
  className,
  children,
}: {
  label: string;
  text: string;
  className?: string;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? CheckIcon : CopyIcon;

  useEffect(() => {
    if (copied === false) return;
    const timeoutId = window.setTimeout(() => setCopied(false), copiedMs);
    return () => window.clearTimeout(timeoutId);
  }, [copied]);

  return (
    <Tip content={children === undefined ? text : undefined}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        className={cn(
          actionClass,
          "flex items-center px-1 py-1 text-white/50 opacity-100 hover:text-white/80",
          className,
        )}
        onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), console.warn)}
      >
        {children}
        {(children === undefined || copied) && <Icon className="size-3.5 shrink-0" weight="bold" />}
      </button>
    </Tip>
  );
}

const copiedMs = 1000;
