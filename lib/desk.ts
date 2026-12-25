import { randomId } from "./ids";
import type { Topic } from "./pipeline/triage";
import type { Store } from "./store/types";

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
}

export const MODELS = [
  { id: "iris.5.glimpse", label: "IRIS 5 Glimpse", note: "fastest" },
  { id: "iris.5.glance", label: "IRIS 5 Glance", note: "balanced" },
  { id: "iris.5.view", label: "IRIS 5 View", note: "more accurate" },
  { id: "iris.5.gaze", label: "IRIS 5 Gaze", note: "best on long videos" },
] as const;

export const AVATARS = [
  { id: "v2-subject-1", label: "Signer 1" },
  { id: "v2-subject-2", label: "Signer 2" },
  { id: "v2-subject-3", label: "Signer 3" },
] as const;

type DeskPatch = Partial<Pick<Desk, "name" | "vocabulary" | "model" | "avatar" | "departments">>;

const deskPrefix = (deskId: string) => `desks/${deskId}/desk/`;

export async function createDesk(store: Store, now = Date.now()): Promise<Desk> {
  const desk: Desk = {
    deskId: randomId(20),
    lineId: randomId(8),
    name: "Maple Street Clinic",
    vocabulary: "",
    model: "iris.5.glance",
    avatar: "v2-subject-2",
    departments: {},
    createdAt: now,
  };
  await Promise.all([
    store.putJson(`${deskPrefix(desk.deskId)}${now}-created.json`, desk),
    store.putJson(`lines/${desk.lineId}.json`, { deskId: desk.deskId }),
  ]);
  return desk;
}

export async function getDesk(store: Store, deskId: string): Promise<Desk | null> {
  const paths = await store.list(deskPrefix(deskId));
  if (paths.length === 0) return null;
  const docs = await Promise.all(paths.map((p) => store.getJson<Desk | DeskPatch>(p)));
  // The first document is the desk; later ones are settings changes, applied in order.
  return docs.reduce<Desk | null>((desk, doc) => (doc ? ({ ...(desk ?? {}), ...doc } as Desk) : desk), null);
}

export async function getDeskByLine(store: Store, lineId: string): Promise<Desk | null> {
  const line = await store.getJson<{ deskId: string }>(`lines/${lineId}.json`);
  return line ? getDesk(store, line.deskId) : null;
}

export async function updateDesk(store: Store, deskId: string, patch: DeskPatch, now = Date.now()): Promise<void> {
  const clean: DeskPatch = {};
  if (typeof patch.name === "string") clean.name = patch.name.trim().slice(0, 60) || "Our desk";
  if (typeof patch.vocabulary === "string") clean.vocabulary = patch.vocabulary.trim().slice(0, 400);
  if (typeof patch.model === "string" && MODELS.some((m) => m.id === patch.model)) clean.model = patch.model;
  if (typeof patch.avatar === "string" && AVATARS.some((a) => a.id === patch.avatar)) clean.avatar = patch.avatar;
  if (patch.departments && typeof patch.departments === "object") {
    clean.departments = Object.fromEntries(Object.entries(patch.departments).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v).trim().slice(0, 40)])) as Desk["departments"];
  }
  await store.putJson(`${deskPrefix(deskId)}${now}-${randomId(5)}-settings.json`, clean);
}
