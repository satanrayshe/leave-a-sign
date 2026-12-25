import type { Metadata } from "next";
import { Signer } from "@/components/app/signer";

export const metadata: Metadata = { title: "Sign your message" };

export default async function Page({ params, searchParams }: { params: Promise<{ lineId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lineId } = await params;
  const m = (await searchParams).m;
  return <Signer lineId={lineId} initialThread={typeof m === "string" && /^[a-z0-9-]{6,40}$/.test(m) ? m : undefined} />;
}
