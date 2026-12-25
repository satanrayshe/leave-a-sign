import { randomId } from "./ids";
import type { Topic } from "./pipeline/triage";
import { mutate, type Store } from "./store/types";
import type { ThreadEvent } from "./threads";

export interface Desk {
  /** Secret: whoever has it can read the inbox. */
  deskId: string;
  /** Public: the link customers sign to. */
  lineId: string;
  name: string;
  /** Names and terms the business uses, passed to IRIS 5 as its `hint`. */
  vocabulary: string;
  model: string;
  avatar: string;
  departments: Partial<Record<Topic, string>>;
  createdAt: number;
  /** When the person who opened the desk agreed to the Sign-Speak end-user terms. */
  agreedAt?: number;
}

export const MODELS = [
  { id: "iris.5.gaze", label: "IRIS 5 Gaze", note: "kept the most detail in our tests" },
  { id: "iris.5.view", label: "IRIS 5 View", note: "not in our tests" },
  { id: "iris.5.glance", label: "IRIS 5 Glance", note: "dropped more detail, costs less" },
  { id: "iris.5.glimpse", label: "IRIS 5 Glimpse", note: "lowest cost, most errors in our tests" },
] as const;

export const AVATARS = [
  { id: "v2-subject-1", label: "Signer 1" },
  { id: "v2-subject-2", label: "Signer 2" },
  { id: "v2-subject-3", label: "Signer 3" },
] as const;

/** Gaze made fewer strict errors than Glance on our held-out clips (eval/RESULTS.md). */
export const DEFAULT_MODEL = "iris.5.gaze";
/** Read-back of avatar replies: clean studio signing, where the cheaper tier is enough. */
export const READBACK_MODEL = "iris.5.glance";

type DeskPatch = Partial<Pick<Desk, "name" | "vocabulary" | "model" | "avatar" | "departments">>;

/** Everything a desk owns, in one document: its settings and the event log of its messages. */
export interface DeskDoc {
  desk: Desk;
  events: ThreadEvent[];
  /** Goes up by one with every change. A page says the highest it has seen, and is never answered from an older copy. */
  rev?: number;
}

export const deskPath = (deskId: string) => `d/${deskId}.json`;
const linePath = (lineId: string) => `lines/${lineId}.json`;

export async function createDesk(store: Store, now = Date.now()): Promise<Desk> {
  const desk: Desk = {
    deskId: randomId(20),
    lineId: randomId(8),
    name: "Maple Street Clinic",
    vocabulary: "",
    model: DEFAULT_MODEL,
    avatar: "v2-subject-2",
    departments: {},
    createdAt: now,
    agreedAt: now,
  };
  await Promise.all([store.write(deskPath(desk.deskId), { desk, events: [], rev: 0 } satisfies DeskDoc, null), store.write(linePath(desk.lineId), { deskId: desk.deskId }, null)]);
  return desk;
}

/**
 * `maxAgeMs` lets a copy from this server's memory answer. `minRev` is the newest revision
 * the asker has already seen: a copy older than that is never used, so a page that has seen
 * a change cannot be shown the state from before it by another server.
 */
export async function getDeskDoc(store: Store, deskId: string, maxAgeMs = 0, minRev = 0): Promise<DeskDoc | null> {
  let doc = await store.read<DeskDoc>(deskPath(deskId), maxAgeMs);
  if (maxAgeMs > 0 && (doc?.value.rev ?? 0) < minRev) doc = await store.read<DeskDoc>(deskPath(deskId), 0);
  return doc?.value ?? null;
}

/** Changes a desk's document. `change` returns null to leave it as it is. */
export async function changeDesk(store: Store, deskId: string, change: (doc: DeskDoc) => DeskDoc | null): Promise<DeskDoc | null> {
  return mutate<DeskDoc>(store, deskPath(deskId), (doc) => {
    const next = doc && change(doc);
    return next ? { ...next, rev: (doc.rev ?? 0) + 1 } : null;
  });
}

export async function getDesk(store: Store, deskId: string, maxAgeMs = 0, minRev = 0): Promise<Desk | null> {
  return (await getDeskDoc(store, deskId, maxAgeMs, minRev))?.desk ?? null;
}

export async function getDeskByLine(store: Store, lineId: string, maxAgeMs = 0, minRev = 0): Promise<Desk | null> {
  // Which desk a line belongs to never changes, so that answer is kept for good.
  const line = await store.read<{ deskId: string }>(linePath(lineId), Infinity);
  return line ? getDesk(store, line.value.deskId, maxAgeMs, minRev) : null;
}

export async function updateDesk(store: Store, deskId: string, patch: DeskPatch): Promise<void> {
  const clean: DeskPatch = {};
  if (typeof patch.name === "string") clean.name = patch.name.trim().slice(0, 60) || "Our desk";
  if (typeof patch.vocabulary === "string") clean.vocabulary = patch.vocabulary.trim().slice(0, 400);
  if (typeof patch.model === "string" && MODELS.some((m) => m.id === patch.model)) clean.model = patch.model;
  if (typeof patch.avatar === "string" && AVATARS.some((a) => a.id === patch.avatar)) clean.avatar = patch.avatar;
  if (patch.departments && typeof patch.departments === "object") {
    clean.departments = Object.fromEntries(Object.entries(patch.departments).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v).trim().slice(0, 40)])) as Desk["departments"];
  }
  await changeDesk(store, deskId, (doc) => ({ ...doc, desk: { ...doc.desk, ...clean } }));
}
