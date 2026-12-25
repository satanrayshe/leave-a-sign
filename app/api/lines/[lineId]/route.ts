import { contextFor, respond } from "@/lib/http";
import { isId } from "@/lib/ids";
import { LIMITS } from "@/lib/limits";
import { SAMPLES } from "@/lib/samples";
import { HttpError, isReplay, requireLine } from "@/lib/service";

type Params = { params: Promise<{ lineId: string }> };

/** What the public signing page needs to know about a desk. Nothing secret. */
export async function GET(req: Request, { params }: Params) {
  return respond(async () => {
    const { lineId } = await params;
    if (!isId(lineId)) throw new HttpError(404, "This link does not lead to a desk.");
    const desk = await requireLine(contextFor(req), lineId);
    return { name: desk.name, replay: isReplay(), maxSeconds: LIMITS.maxRecordSeconds, maxBytes: LIMITS.maxUploadBytes, samples: SAMPLES };
  });
}
