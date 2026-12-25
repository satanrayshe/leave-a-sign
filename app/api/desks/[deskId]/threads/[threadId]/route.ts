import { body, contextFor, respond } from "@/lib/http";
import { isId } from "@/lib/ids";
import type { Topic, Urgency } from "@/lib/pipeline/triage";
import { addNote, correctSentence, deleteThread, HttpError, mediaUrl, readBack, reply, requireDesk, setStatus, setTriage } from "@/lib/service";
import type { DeskStatus } from "@/lib/threads";

type Params = { params: Promise<{ deskId: string; threadId: string }> };

type Action =
  | { action: "correct"; sentenceIndex: number; text: string }
  | { action: "triage"; topic?: Topic; urgency?: Urgency; department?: string }
  | { action: "status"; status: DeskStatus }
  | { action: "note"; text: string }
  | { action: "reply"; text: string; asl: boolean }
  | { action: "readback"; replyId: string }
  | { action: "delete" };

const STATUSES: DeskStatus[] = ["new", "open", "replied", "closed"];
const URGENCIES: Urgency[] = ["emergency", "today", "routine"];
const TOPICS: Topic[] = ["appointment", "billing", "prescription", "order", "repair", "complaint", "health", "question", "other"];

/** Everything staff can do to one message. */
export async function POST(req: Request, { params }: Params) {
  return respond(async () => {
    const { deskId, threadId } = await params;
    if (!isId(deskId) || !isId(threadId)) throw new HttpError(404, "This message does not exist.");
    const c = contextFor(req);
    const desk = await requireDesk(c, deskId);
    const a = await body<Action>(req);
    const withMedia = async (t: Awaited<ReturnType<typeof setStatus>>) => ({ thread: { ...t, mediaUrl: await mediaUrl(c, t) } });

    switch (a.action) {
      case "correct":
        if (!Number.isInteger(a.sentenceIndex) || a.sentenceIndex < 0 || typeof a.text !== "string") throw new HttpError(400, "Bad correction.");
        return withMedia(await correctSentence(c, desk, threadId, a.sentenceIndex, a.text));
      case "triage":
        if (a.topic && !TOPICS.includes(a.topic)) throw new HttpError(400, "Unknown topic.");
        if (a.urgency && !URGENCIES.includes(a.urgency)) throw new HttpError(400, "Unknown urgency.");
        return withMedia(await setTriage(c, desk, threadId, { topic: a.topic, urgency: a.urgency, department: typeof a.department === "string" ? a.department.slice(0, 40) : undefined }));
      case "status":
        if (!STATUSES.includes(a.status)) throw new HttpError(400, "Unknown status.");
        return withMedia(await setStatus(c, desk, threadId, a.status));
      case "note":
        return withMedia(await addNote(c, desk, threadId, String(a.text ?? "")));
      case "reply": {
        const r = await reply(c, desk, threadId, String(a.text ?? ""), Boolean(a.asl));
        return { ...(await withMedia(r.thread)), aslError: r.aslError };
      }
      case "readback":
        return withMedia(await readBack(c, desk, threadId, String(a.replyId ?? "")));
      case "delete":
        await deleteThread(c, desk, threadId);
        return { deleted: true };
      default:
        throw new HttpError(400, "Unknown action.");
    }
  });
}
