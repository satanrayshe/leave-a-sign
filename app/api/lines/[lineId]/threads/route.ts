import { body, contextFor, respond } from "@/lib/http";
import { isId } from "@/lib/ids";
import { HttpError, requireLine, startThread, type StartInput } from "@/lib/service";

type Params = { params: Promise<{ lineId: string }> };

/** Start a message. For a recording, the answer says where the browser uploads it. */
export async function POST(req: Request, { params }: Params) {
  return respond(async () => {
    const { lineId } = await params;
    if (!isId(lineId)) throw new HttpError(404, "This link does not lead to a desk.");
    const c = contextFor(req);
    const desk = await requireLine(c, lineId);
    const input = await body<StartInput>(req);
    if (!["camera", "upload", "sample"].includes(input.source)) throw new HttpError(400, "Unknown source.");
    return startThread(c, desk, input);
  });
}
