import Link from "next/link";
import { Hand, TriangleAlert } from "lucide-react";
import { Confidence } from "@/components/app/confidence";
import { OpenDesk } from "@/components/app/open-desk";
import recorded from "@/lib/fixtures/recorded.json";
import { gate } from "@/lib/pipeline/gate";
import { toSentences, sentencesToText } from "@/lib/pipeline/postprocess";
import { findDetails } from "@/lib/pipeline/triage";
import type { Segment } from "@/lib/signspeak";

type Recorded = { text: string | null; confidence: number | null; segments: Segment[]; usage: { input_seconds: number } | null };
const table = recorded as unknown as Record<string, Record<string, Recorded>>;

/** A real IRIS 5 response for a bundled clip, shown exactly as the desk would show it. */
function specimen(id: string) {
  const r = table[id]?.["iris.5.glance"];
  if (!r) return null;
  const text = sentencesToText(toSentences(r.segments)) || (r.text ?? "");
  return { text, confidence: r.confidence, details: findDetails(text), verdict: gate({ status: "completed", text, confidence: r.confidence, durationSec: r.usage?.input_seconds, segments: r.segments }) };
}

function Marked({ text, marks }: { text: string; marks: string[] }) {
  const parts = marks.length ? text.split(new RegExp(`(${marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`)) : [text];
  return (
    <>
      {parts.map((p, i) =>
        marks.includes(p) ? (
          <mark key={i} className="tabular rounded-sm bg-flag-wash px-0.5 font-semibold text-flag-ink underline decoration-flag decoration-2 underline-offset-2">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}

export default function Home() {
  const clear = specimen("e10");
  const doubtful = specimen("e09");

  return (
    <div className="mx-auto w-full max-w-6xl flex-1 px-5 sm:px-8">
      <header className="flex h-16 items-center justify-between">
        <span className="flex items-center gap-2.5 text-lg font-bold">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-md bg-teal text-foreground">
            <Hand className="size-4.5" />
          </span>
          Leave a Sign
        </span>
        <nav className="flex items-center gap-5 text-sm font-medium" aria-label="Site">
          <a href="#how" className="underline-offset-4 hover:underline max-sm:hidden">
            How it works
          </a>
          <Link href="/about" className="underline-offset-4 hover:underline">
            Privacy and limits
          </Link>
        </nav>
      </header>

      <main id="main">
        <section className="grid items-start gap-10 pb-16 pt-8 lg:grid-cols-[1fr_27rem] lg:pt-14">
          <div className="enter">
            <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-[3.4rem]">A message line your Deaf customers can sign to.</h1>
            <p className="mt-5 max-w-xl text-xl leading-relaxed text-muted-foreground">
              They record a message in ASL. Your front desk reads it in English, with the video beside it and every doubtful part marked. Your reply goes back in text and in ASL.
            </p>
            <OpenDesk className="mt-8" />
            <p className="mt-3 text-sm text-muted-foreground">No account. You get a private inbox with sample messages, and a customer link you can sign to from your phone.</p>
          </div>

          {/* The product's own output, not an illustration: a bundled clip and what IRIS 5 returned for it. */}
          {clear && (
            <figure className="enter-2 rounded-2xl border bg-card p-3 shadow-[0_2.8px_2.2px_rgba(0,_0,_0,_0.034),_0_6.7px_5.3px_rgba(0,_0,_0,_0.048),_0_12.5px_10px_rgba(0,_0,_0,_0.06),_0_22.3px_17.9px_rgba(0,_0,_0,_0.072),_0_41.8px_33.4px_rgba(0,_0,_0,_0.086),_0_100px_80px_rgba(0,_0,_0,_0.12)]">
              <video src="/samples/e10.mp4" autoPlay muted loop playsInline className="aspect-[16/9] w-full rounded-xl bg-foreground object-cover" aria-label="A signer giving hotline hours and a phone number in ASL" />
              <div className="px-2 pb-1 pt-3">
                <p className="text-lg leading-relaxed">
                  <Marked text={clear.text} marks={clear.details.map((d) => d.text)} />
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-sm">
                  <Confidence value={clear.confidence} />
                  <span className="text-muted-foreground">{clear.details.length} details to verify</span>
                </div>
              </div>
              <figcaption className="px-2 pb-1 pt-2 text-xs text-muted-foreground">Real output from IRIS 5 Glance on a public-domain USDA video. The yellow parts are what staff are asked to check against the video.</figcaption>
            </figure>
          )}
        </section>

        <section id="how" className="border-t py-14" aria-labelledby="how-h">
          <h2 id="how-h" className="max-w-2xl text-3xl font-bold tracking-tight">Leaving a voicemail has never been an option. This is the signed version.</h2>
          <ol className="mt-8 grid gap-x-10 gap-y-8 md:grid-cols-3">
            <li>
              <p className="tabular font-mono text-sm text-teal-ink">Customer</p>
              <h3 className="mt-1 text-xl font-semibold">Signs, then approves the English</h3>
              <p className="mt-2 text-muted-foreground">The camera page needs no sound and very little reading. Before anything is sent, the signer sees what was understood, can watch it signed back by an avatar, fix the words, or sign again.</p>
            </li>
            <li>
              <p className="tabular font-mono text-sm text-teal-ink">Front desk</p>
              <h3 className="mt-1 text-xl font-semibold">Reads, checks and routes</h3>
              <p className="mt-2 text-muted-foreground">Messages arrive sorted by urgency and topic. Select a sentence to play that part of the video. Times, dates and numbers are marked for checking. Corrections go back to Sign-Speak as feedback.</p>
            </li>
            <li>
              <p className="tabular font-mono text-sm text-teal-ink">Reply</p>
              <h3 className="mt-1 text-xl font-semibold">Goes back in ASL</h3>
              <p className="mt-2 text-muted-foreground">Staff type a short reply. A plain-language check catches idioms and long sentences, then the reply is delivered as text and as a signed video on the customer&apos;s own page.</p>
            </li>
          </ol>
        </section>

        {doubtful && (
          <section className="grid gap-10 border-t py-14 lg:grid-cols-[1fr_27rem]" aria-labelledby="doubt-h">
            <div>
              <h2 id="doubt-h" className="max-w-xl text-3xl font-bold tracking-tight">A wrong translation is worse than none, so nothing is delivered silently.</h2>
              <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted-foreground">
                On the right is another real response. The signer said <strong className="text-foreground">hot weather</strong>; the model wrote <strong className="text-foreground">winter</strong>. Its confidence was lower than usual, so the message is held for a check on both sides instead of being passed along as fact.
              </p>
              <ul className="mt-6 space-y-3 text-lg">
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>Small videos are enlarged in the browser before they are sent, because IRIS 5 returned nothing for our 640-pixel test clips and read them once enlarged.</span>
                </li>
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>The signer&apos;s video always travels with the text, so staff can look for themselves.</span>
                </li>
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>Messages that sound like an emergency are not answered by message. Staff are told to use a relay call or a live interpreter.</span>
                </li>
              </ul>
            </div>
            <figure className="self-start rounded-2xl border-2 border-flag bg-card p-3">
              <video src="/samples/e09.mp4#t=1" muted loop playsInline controls preload="metadata" className="aspect-[16/9] w-full rounded-xl bg-foreground object-cover" aria-label="A signer explaining the two-hour rule in ASL" />
              <div className="px-2 pb-1 pt-3">
                <p className="text-lg leading-relaxed">{doubtful.text}</p>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2.5 text-sm">
                  <Confidence value={doubtful.confidence} />
                  <span className="inline-flex items-center gap-1.5 font-semibold text-flag-ink">
                    <TriangleAlert aria-hidden className="size-4" /> Held for a check
                  </span>
                </div>
              </div>
            </figure>
          </section>
        )}

        <section className="border-t py-14" aria-labelledby="why-h">
          <h2 id="why-h" className="text-3xl font-bold tracking-tight">Why a message line</h2>
          <div className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
            <p className="text-lg leading-relaxed text-muted-foreground">
              Most businesses can only be reached by phone or in written English. For many Deaf adults, ASL is the first language and English the second. In a US study, <strong className="text-foreground">48% of Deaf ASL users had inadequate health literacy</strong>, about seven times the rate of hearing participants.
              <a href="https://pubmed.ncbi.nlm.nih.gov/26513036/" className="ml-1 whitespace-nowrap text-sm underline underline-offset-2">
                McKee et al., 2015
              </a>
            </p>
            <p className="text-lg leading-relaxed text-muted-foreground">
              Calling through a relay service does not fix it. When deaf and hearing callers phoned <strong className="text-foreground">445 Idaho clinics</strong> for a new-patient appointment, the deaf callers were significantly less likely to get one.
              <a href="https://jamanetwork.com/journals/jamanetworkopen/fullarticle/2775281" className="ml-1 whitespace-nowrap text-sm underline underline-offset-2">
                Schniedewind et al., JAMA Network Open, 2021
              </a>
            </p>
          </div>
          <p className="mt-6 max-w-3xl text-lg leading-relaxed">
            Leave a Sign is for the routine messages that never get an interpreter: move an appointment, ask about a bill, report a broken heater. It does not replace interpreters for appointments, medical decisions or anything urgent, and it says so to both sides.
          </p>
          <OpenDesk className="mt-8" />
        </section>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t py-6 text-sm text-muted-foreground">
        <p>Built on the Sign-Speak API: IRIS 5 for ASL to English, and the signing avatar for replies.</p>
        <p className="flex gap-4">
          <Link href="/about" className="underline underline-offset-4">
            Privacy and limits
          </Link>
          <a href="https://github.com/satanrayshe/leave-a-sign" className="underline underline-offset-4">
            Source
          </a>
        </p>
      </footer>
    </div>
  );
}
