import { cn } from "@npc-cli/util";
import { type ReactNode, useState } from "react";

/** Its children, eased open or shut by their height. Mounted once first open, then kept, inert whilst shut */
export default function Fold({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return (
    <div
      inert={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-300 ease-out",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className={cn("min-h-0 overflow-hidden", className)}>{opened && children}</div>
    </div>
  );
}
