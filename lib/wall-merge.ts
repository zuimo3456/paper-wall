import {itemSchema, type Paper, type WallItem} from "./wall-model.ts";

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Each side is compared with the version the user actually edited.
// A null result always requires a human decision, never a last-writer-wins PUT.
export function mergeChanges(base: WallItem, local: WallItem, remote: WallItem): WallItem | null {
  if ([local, remote].some(x => x.id !== base.id || x.kind !== base.kind || x.createdAt !== base.createdAt)) return null;
  let conflict = false;
  function pick<T>(before: T, mine: T, theirs: T): T {
    if (equal(mine, before)) return theirs;
    if (!equal(theirs, before) && !equal(mine, theirs)) conflict = true;
    return mine;
  }
  const result = {...remote};
  result.title = pick(base.title, local.title, remote.title);
  if (base.kind !== "layout" && local.kind !== "layout" && remote.kind !== "layout" && result.kind !== "layout") {
    result.note = pick(base.note, local.note, remote.note);
    result.archivedAt = pick(base.archivedAt, local.archivedAt, remote.archivedAt);
  }
  if (base.kind === "layout" && local.kind === "layout" && remote.kind === "layout" && result.kind === "layout") {
    const pos = (p: typeof base) => [p.x, p.y];
    [result.x, result.y] = pick(pos(base), pos(local), pos(remote));
  }
  if (base.kind === "paper" && local.kind === "paper" && remote.kind === "paper" && result.kind === "paper") {
    const pose = (p: Paper) => [p.x, p.y, p.tilt];
    [result.x, result.y, result.tilt] = pick(pose(base), pose(local), pose(remote));
    result.color = pick(base.color, local.color, remote.color);
    // A cleared zone must be sent as an explicit empty string for legacy-compatible servers.
    const zone = pick(base.zone ?? "", local.zone ?? "", remote.zone ?? "");
    if (zone || base.zone !== undefined || remote.zone !== undefined) result.zone = zone;
    const ids = (p: Paper) => p.stages.map(s => s.id);
    if ([base,local,remote].some(p => new Set(ids(p)).size !== p.stages.length)) return null;
    const order = pick(ids(base), ids(local), ids(remote));
    const stages: Paper["stages"] = [];
    for (const id of new Set([...order, ...ids(base)])) {
      const step = (p: Paper) => p.stages.find(s => s.id === id);
      const b = step(base), l = step(local), r = step(remote);
      // Deleting a step that was edited elsewhere needs confirmation.
      const merged = b && l && r
        ? {id, text: pick(b.text, l.text, r.text), done: pick(b.done, l.done, r.done)}
        : pick(b, l, r);
      if (merged) stages.push(merged);
    }
    result.stages = stages;
  }
  const parsed = itemSchema.safeParse(result);
  return conflict || !parsed.success ? null : parsed.data;
}
