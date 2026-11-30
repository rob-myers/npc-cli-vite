/**
 * Based on https://www.npmjs.com/package/cli-high
 *
 * Jsh highlighting as opposed to xterm.js theme.
 */

import { tokenize } from "sugar-high";
import { ansi } from "./const";

export function highlight(code: string) {
  const tokens = tokenize(code);
  let out = "";
  for (let i = 0; i < tokens.length; i++) {
    const elided = elisionAt(tokens, i);
    if (elided > 0) {
      out +=
        ansi.Grey +
        tokens
          .slice(i, i + elided)
          .map(([, value]) => value)
          .join("");
      i += elided - 1;
    } else {
      out += getCharsFromToken(tokens, i);
      if (isBareSeparator(tokens, i)) out += " ";
    }
  }
  return out;
}

/** Whether token `i` is a `,` or `:` with no space after, e.g. `{a:1,b:2}`, which reads as `{a: 1, b: 2}`. */
function isBareSeparator(tokens: [number, string][], i: number) {
  const [type, value] = tokens[i];
  const next = tokens[i + 1]?.[0];
  return type === 7 && (value === "," || value === ":") && next !== undefined && next !== 9 && next !== 10;
}

/** How many tokens from `i` make a value cut short in display, e.g. `{...}`, `[...]` or `ƒ name`, else 0 */
function elisionAt(tokens: [number, string][], i: number) {
  const five = tokens.slice(i, i + 5);
  if (five.length === 5 && five.every(([type]) => type === 7)) {
    const text = five.map(([, value]) => value).join("");
    if (text === "{...}" || text === "[...]") return 5;
  }
  if (
    tokens[i][1] === "…" &&
    tokens
      .slice(i, i + 8)
      .map(([, value]) => value)
      .join("")
      .match(/^… \(\+\d+ chars\)$/)
  ) {
    return 8;
  }
  if (tokens[i][1] === "ƒ" && tokens[i + 1]?.[1] === " " && tokens[i + 2]?.[0] === 0) return 3;
  return 0;
}

function getCharsFromToken(tokens: [number, string][], i: number) {
  const [type, value] = tokens[i];
  if (isKey(tokens, i)) return ansi.White + value;
  switch (type) {
    case 1: // keyword
      return (literals.has(value) ? ansi.YellowFaint : ansi.Yellow) + value;
    case 2: // string
      return ansi.GreenDark + value;
    case 3: // class, number or null
      return (/^[A-Z]/.test(value) && value !== "NaN" && value !== "Infinity" ? ansi.Yellow : ansi.YellowFaint) + value;
    case 7: // sign
      return ansi.BlueBold + value + ansi.BoldReset;
    default:
      return ansi.Yellow + value;
  }
}

/** Whether token `i` is an object's key, e.g. `a` in `{a: 1}`, but not in `x ? a : b`. */
function isKey(tokens: [number, string][], i: number) {
  const type = tokens[i][0];
  if (type === 7 || type === 9 || type === 10 || tokens[i + 1]?.[1] !== ":") return false;
  let j = i - 1;
  while (j >= 0 && (tokens[j][0] === 9 || tokens[j][0] === 10)) j--;
  return j < 0 || (tokens[j][0] === 7 && (tokens[j][1] === "{" || tokens[j][1] === ","));
}

/** Keywords coloured as values */
const literals = new Set(["true", "false", "undefined", "null"]);
