import { contextFor, respond } from "@/lib/http";
import { generationStatus, HttpError } from "@/lib/service";

type Params = { params: Promise<{ genId: string }> };

/** Progress of a signing-avatar video. Download links are short-lived, so this is asked each time. */
export async function GET(req: Request, { params }: Params) {
  return respond(async () => {
    const { genId } = await params;
    if (!/^slggen_[a-z0-9]{8,64}$/.test(genId)) throw new HttpError(404, "Unknown video.");
    return generationStatus(contextFor(req), genId);
  });
}
