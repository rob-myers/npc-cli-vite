/** `defaults` with what was `saved` over them, dropping any setting since retired */
export function keepKnown<T extends object>(defaults: T, saved?: Partial<T>): T {
  const keys = Object.keys(defaults) as (keyof T)[];
  return Object.fromEntries(keys.map((key) => [key, saved?.[key] ?? defaults[key]])) as T;
}

/**
 * An error for a setting refused, then what may be given, a line each. A known one with a bad value shows its line alone.
 * Plain text: the shell colours it (`shell/error-message.ts`)
 */
export function settingError({ key, value, takes, commands, parts = {} }: Refused) {
  const known = takes[key];
  const shown: Record<string, Choices> =
    known !== undefined
      ? { [`${key}:`]: known }
      : {
          ...(commands === undefined ? {} : { commands }),
          ...Object.fromEntries(Object.entries(takes).map(([k, choices]) => [`${k}:`, choices])),
          ...parts,
        };
  const width = Math.max(...Object.keys(shown).map((label) => label.length));
  const rows = Object.entries(shown).map(
    ([label, choices]) => `  ${label.padEnd(width)}  ${typeof choices === "string" ? choices : choices.join(" | ")}`,
  );
  const why =
    known !== undefined
      ? `\`${key}\` cannot be \`${value}\``
      : `unknown \`${key}${value === true ? "" : `:${value}`}\``;
  return Error([why, ...rows].join("\n"));
}

type Refused = {
  key: string;
  value: unknown;
  /** By setting */
  takes: Record<string, Choices>;
  /** Bare words and flags, e.g. `off` */
  commands?: Choices;
  /** What a setting's name or choices are made of, e.g. `who` in `who.where` */
  parts?: Record<string, Choices>;
};

/** What may be chosen, else what kind of value, e.g. `<metres>` */
type Choices = string | readonly string[];
