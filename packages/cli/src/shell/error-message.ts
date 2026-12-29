import { ansi } from "./const";

/**
 * An error for a tty: the commands it came from in red, then its words, with settings, choices and code picked out.
 * One with its own ansi colours keeps them
 */
export function formatError(message: string) {
  const [prefix] = message.match(prefixRegex) ?? [""];
  const lines = message.slice(prefix.length).split(/\r?\n/);
  return lines
    .map((line, i) => {
      const from = i === 0 ? `${ansi.Red}${prefix}${ansi.Reset}` : "";
      return from + (line.includes("\x1b") ? `${ansi.Red}${line}` : colourLine(line)) + ansi.Reset;
    })
    .join("\n");
}

function colourLine(line: string) {
  if (line.length > maxColoured) return base + line;
  return base + line.replace(tokenRegex, (token, ...rest) => `${colourToken(token, rest.at(-1))}${base}`);
}

function colourToken(token: string, found: Found) {
  if (found.code !== undefined) return ansi.Yellow + token;
  if (found.quoted !== undefined) return ansi.GreenBright + token;
  if (found.blank !== undefined) return ansi.Grey + ansi.Italic + token;
  if (found.flag !== undefined) return ansi.Cyan + token;
  if (found.key !== undefined) return `${ansi.Cyan}${found.key}${ansi.Grey}:${ansi.GreenBright}${found.value ?? ""}`;
  if (found.oneOf !== undefined) return found.oneOf + colourChoices(found.listed ?? "");
  return colourChoices(token); // `{a,b}` or `a | b`
}

/** Choices green, what separates them grey */
function colourChoices(text: string) {
  return text.replace(/[{}|]|,(?=\s)|,|[^{}|,\s]+/g, (x) => (/^[{}|,]$/.test(x) ? ansi.Grey : ansi.GreenBright) + x);
}

type Found = Partial<Record<"code" | "quoted" | "blank" | "flag" | "key" | "value" | "oneOf" | "listed", string>>;

const base = `${ansi.Reset}${ansi.White}`;

/** A longer line is left plain: matching is quadratic in a long word */
const maxColoured = 1000;

/** The commands an error came through, e.g. `trauma: ` or `foo: move: ` */
const prefixRegex = /^(?:[\w./-]+: )+/;

/** In order: `code`, "quoted", <blank>, {a,b}, a | b, one of a, b, --flag, key:value. Not `found: x`, as prose has it */
const tokenRegex = new RegExp(
  [
    "(?<code>`[^`]+`)",
    '(?<quoted>"[^"]*")',
    "(?<blank><[^<>]+>)",
    "\\{[^{}\\s]+\\}",
    "[\\w.,-]+(?: \\| [\\w.,-]+)+",
    "(?<oneOf>one of:? )(?<listed>[\\w.-]+(?:, ?(?!or\\b)[\\w.-]+)+)",
    "(?<flag>--[a-zA-Z][\\w-]*)",
    '(?<key>[a-zA-Z][\\w.-]*):(?! \\S)(?<value>[^\\s<>{}`"|;,()\\[\\]]+(?:,[^\\s<>{}`"|;,()\\[\\]]+)*)?',
  ].join("|"),
  "g",
);
