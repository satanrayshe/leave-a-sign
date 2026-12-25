import type { Metadata } from "next";
import { Desk } from "@/components/app/desk";

export const metadata: Metadata = { title: "Desk inbox", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ deskId: string }> }) {
  const { deskId } = await params;
  return <Desk deskId={deskId} />;
}
