import { body, contextFor, respond } from "@/lib/http";
import { isId } from "@/lib/ids";
import { advanceReplies, advanceThread, discardThread, HttpError, loadThread, markRead, mediaUrl, requireLine, sendThread, signBack, signerView } from "@/lib/service";

type Params = { params: Promise<{ lineId: string; threadId: string }> };

/** The sample messages every desk starts with belong to the desk, not to a visitor of its public link. */
const ownThread = (id: unknown): id is string => isId(id) && !id.startsWith("sample-");

type Action = { action: "send"; text: string; note?: string; name?: string; contact?: string } | { action: "signback"; text: string } | { action: "read" } | { action: "discard" };

/** The signer's view of their message. Polling this is what moves the translation along. */
export async function GET(req: Request, { params }: Params) {
  return respond(async () => {
    const { lineId, threadId } = await params;
    if (!isId(lineId) || !ownThread(threadId)) throw new HttpError(404, "This message does not exist.");
    const c = contextFor(req);
    const desk = await requireLine(c, lineId);
    let thread = await advanceThread(c, desk, threadId);
    // Replies are checked by IRIS 5 before the signer is shown the ASL video.
    if (thread.sent && thread.replies.length) thread = await advanceReplies(c, desk, thread);
    return { desk: desk.name, thread: signerView(thread, await mediaUrl(c, thread)) };
  });
}

export async function POST(req: Request, { params }: Params) {
  return respond(async () => {
    const { lineId, threadId } = await params;
    if (!isId(lineId) || !ownThread(threadId)) throw new HttpError(404, "This message does not exist.");
    const c = contextFor(req);
    const desk = await requireLine(c, lineId);
    const a = await body<Action>(req);
    if (a.action === "send") await sendThread(c, desk, threadId, { text: String(a.text ?? ""), note: typeof a.note === "string" ? a.note : "", name: typeof a.name === "string" ? a.name : "", contact: typeof a.contact === "string" ? a.contact : "" });
    else if (a.action === "signback") await signBack(c, desk, threadId, String(a.text ?? ""));
    else if (a.action === "read") await markRead(c, desk, threadId);
    else if (a.action === "discard") {
      await discardThread(c, desk, threadId);
      return { desk: desk.name, thread: null };
    }
    else throw new HttpError(400, "Unknown action.");
    const thread = await loadThread(c, desk, threadId);
    return { desk: desk.name, thread: signerView(thread, await mediaUrl(c, thread)) };
  });
}
