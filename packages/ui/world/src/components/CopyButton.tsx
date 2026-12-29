import { cn, Tip } from "@npc-cli/util";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { actionClass } from "../service/overlay";

/** Copies `text`, ticked for a moment once it has */
export default function CopyButton({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? CheckIcon : CopyIcon;

  useEffect(() => {
    if (copied === false) return;
    const timeoutId = window.setTimeout(() => setCopied(false), copiedMs);
    return () => window.clearTimeout(timeoutId);
  }, [copied]);

  return (
    <Tip content={label}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        className={cn(actionClass, "flex items-center px-1 py-1 text-white/50 opacity-100 hover:text-white/80")}
        onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), console.warn)}
      >
        <Icon className="size-3.5" weight="bold" />
      </button>
    </Tip>
  );
}

const copiedMs = 1000;
