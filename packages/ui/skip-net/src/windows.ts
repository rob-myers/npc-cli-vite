import { articleKeyOf } from "./articles";
import type { SkipNetContent, SkipNetWindow } from "./schema";

/** What its tab names it, e.g. its article's key */
export function titleOf(win: SkipNetWindow): string {
  return win.kind === "chat" ? "chat" : (articleKeyOf(win.articleKey) ?? "article");
}

/** The document shown: the one with the highest `z` */
export function frontOf(windows: SkipNetWindow[]): undefined | SkipNetWindow {
  return windows.reduce<undefined | SkipNetWindow>(
    (front, x) => (front === undefined || x.z > front.z ? x : front),
    undefined,
  );
}

/** A document showing `content`, in front */
export function newWindow(windows: SkipNetWindow[], content: SkipNetContent): SkipNetWindow {
  const lastId = Math.max(0, ...windows.map((x) => Number(x.id.slice(1)) || 0));
  return { ...content, id: `w${lastId + 1}`, z: (frontOf(windows)?.z ?? 0) + 1 };
}

/** `id` in front of every other, the rest kept in order, numbered from 1 */
export function restack(windows: SkipNetWindow[], id: string): SkipNetWindow[] {
  const order = [...windows].sort((a, b) => a.z - b.z);
  const target = order.findIndex((x) => x.id === id);
  if (target !== -1) order.push(...order.splice(target, 1));
  const zOf = new Map(order.map((x, i) => [x.id, i + 1]));
  return windows.map((x) => ({ ...x, z: zOf.get(x.id) ?? x.z }));
}
