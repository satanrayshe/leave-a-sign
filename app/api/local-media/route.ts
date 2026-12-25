import { promises as fs } from "node:fs";
import path from "node:path";
import { LIMITS } from "@/lib/limits";
import { getStore } from "@/lib/store";

/**
 * Only used with the local-disk store (development and self-hosting). On Vercel the
 * browser uploads straight to private Blob storage and this route answers 404.
 */
const root = () => path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), ".data"));
const safe = (p: string | null) => (p && /^media\/[a-z0-9]+\/[a-z0-9]+\.(webm|mp4|mov)$/.test(p) ? path.join(root(), p) : null);

export async function PUT(req: Request) {
  const url = new URL(req.url);
  const file = safe(url.searchParams.get("path"));
  if (getStore().kind !== "fs" || !file) return new Response("Not found", { status: 404 });
  if (Number(req.headers.get("content-length")) > LIMITS.maxUploadBytes) return new Response("Too large", { status: 413 });
  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length > LIMITS.maxUploadBytes) return new Response("Too large", { status: 413 });
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    // "wx": a video that has landed cannot be swapped for another one later.
    await fs.writeFile(file, bytes, { flag: "wx" });
  } catch {
    return new Response("Already uploaded", { status: 409 });
  }
  return Response.json({ ok: true });
}

export async function GET(req: Request) {
  const file = safe(new URL(req.url).searchParams.get("path"));
  if (getStore().kind !== "fs" || !file) return new Response("Not found", { status: 404 });
  try {
    const bytes = await fs.readFile(file);
    const type = file.endsWith(".mp4") ? "video/mp4" : file.endsWith(".mov") ? "video/quicktime" : "video/webm";
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": type, "Cache-Control": "private, max-age=600" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
