export function ChatIcon() {
  return (
    <svg {...svgProps}>
      <path d="M4 6h24v15H14l-6 5v-5H4z" />
      <path d="M9 11h14M9 15h10" />
    </svg>
  );
}

export function DocumentIcon() {
  return (
    <svg {...svgProps}>
      <path d="M8 3h11l6 6v20H8z" />
      <path d="M19 3v6h6" />
      <path d="M11 14h10M11 18h10M11 22h7" />
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg {...svgProps}>
      <path d="M3 9h10l2 3h14v15H3z" />
      <path d="M3 12h26" />
    </svg>
  );
}

/** A screen with a play mark, for a video article */
export function VideoFileIcon() {
  return (
    <svg {...svgProps}>
      <rect x="4" y="7" width="24" height="18" rx="2" />
      <path d="M13 11.5v9l7.5-4.5z" />
    </svg>
  );
}

/** Drawn in the text's colour */
const svgProps = {
  width: 32,
  height: 32,
  viewBox: "0 0 32 32",
  fill: "var(--color-mac-window)",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;
