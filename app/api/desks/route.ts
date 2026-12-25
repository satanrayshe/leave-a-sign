import { createDesk } from "@/lib/desk";
import { contextFor, respond } from "@/lib/http";
import { spend } from "@/lib/limits";

/** Open a new demo desk. No account: the returned deskId is the key to its inbox. */
export async function POST(req: Request) {
  return respond(async () => {
    const c = contextFor(req);
    await spend(c.store, "desk", c.visitor, c.now());
    const desk = await createDesk(c.store, c.now());
    return { deskId: desk.deskId, lineId: desk.lineId };
  });
}
