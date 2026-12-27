import Link from "next/link";
import { Hand, TriangleAlert } from "lucide-react";
import { Confidence } from "@/components/app/confidence";
import { OpenDesk } from "@/components/app/open-desk";
import recorded from "@/lib/fixtures/recorded.json";
import { QuietVideo } from "@/components/app/quiet-video";
import results from "@/eval/results.json";
import { DEFAULT_MODEL } from "@/lib/desk";
import { sampleById } from "@/lib/samples";
import { toSentences, sentencesToText } from "@/lib/pipeline/postprocess";
import { findDetails } from "@/lib/pipeline/triage";
import type { Segment } from "@/lib/signspeak";

type Recorded = { text: string | null; confidence: number | null; segments: Segment[]; usage: { input_seconds: number } | null };
const table = recorded as unknown as Record<string, Record<string, Recorded>>;

/** A real IRIS 5 response for a bundled clip, shown exactly as the desk would show it. */
function specimen(id: string) {
  const r = table[id]?.[DEFAULT_MODEL];
  if (!r) return null;
  const text = sentencesToText(toSentences(r.segments)) || (r.text ?? "");
  return { text, confidence: r.confidence, details: findDetails(text), script: sampleById(id)?.script };
}

const small = results.small_videos;
const heldOut = results.gate_rows.find((r) => r.kind === "heldout" && r.model === DEFAULT_MODEL);

function Marked({ text, marks }: { text: string; marks: string[] }) {
  const parts = marks.length ? text.split(new RegExp(`(${marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`)) : [text];
  return (
    <>
      {parts.map((p, i) =>
        marks.includes(p) ? (
          <mark key={i} className="tabular whitespace-nowrap rounded-sm bg-flag-wash px-0.5 font-semibold text-flag-ink underline decoration-flag decoration-2 underline-offset-2">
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
  const clear = specimen("v02");
  const wrong = specimen("v01");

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
              They record a message in ASL. Your front desk reads it in English, with the video beside it and the days, times and numbers marked for checking. Your reply goes back in text and in ASL.
            </p>
            <OpenDesk className="mt-8" />
            <p className="mt-3 text-sm text-muted-foreground">No account. You get a private inbox with sample messages, and a customer link you can sign to from your phone.</p>
          </div>

          {/* The product's own output, not an illustration: a bundled clip and what IRIS 5 returned for it. */}
          {clear && (
            <figure className="enter-2 rounded-2xl border bg-card p-3 shadow-[0_2.8px_2.2px_rgba(0,_0,_0,_0.034),_0_6.7px_5.3px_rgba(0,_0,_0,_0.048),_0_12.5px_10px_rgba(0,_0,_0,_0.06),_0_22.3px_17.9px_rgba(0,_0,_0,_0.072),_0_41.8px_33.4px_rgba(0,_0,_0,_0.086),_0_100px_80px_rgba(0,_0,_0,_0.12)]">
              <QuietVideo src="/samples/v02.mp4" className="aspect-[16/9] w-full rounded-xl bg-foreground object-contain" label="The Sign-Speak avatar signing a message about a bill" />
              <div className="px-2 pb-1 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What the avatar was asked to sign</p>
                <p className="mt-0.5 leading-relaxed text-muted-foreground">{clear.script}</p>
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What IRIS 5 Gaze read</p>
                <p className="mt-0.5 text-lg leading-relaxed">
                  <Marked text={clear.text} marks={clear.details.map((d) => d.text)} />
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-sm">
                  <Confidence value={clear.confidence} />
                  <span className="text-muted-foreground">{clear.details.length === 1 ? "1 detail" : `${clear.details.length} details`} to verify</span>
                </div>
              </div>
              <figcaption className="px-2 pb-1 pt-2 text-xs text-muted-foreground">Recorded output of IRIS 5 Gaze for a clip signed by the Sign-Speak avatar, a computer-generated signer. No person appears in it. The yellow parts are what the signer and staff are asked to check.</figcaption>
            </figure>
          )}
        </section>

        <section id="how" className="border-t py-14" aria-labelledby="how-h">
          <h2 id="how-h" className="max-w-2xl text-3xl font-bold tracking-tight">Voicemail was built for voices. This one is built for signing.</h2>
          <ol className="mt-8 grid gap-x-10 gap-y-8 md:grid-cols-3">
            <li>
              <p className="tabular font-mono text-sm text-teal-ink">Customer</p>
              <h3 className="mt-1 text-xl font-semibold">Signs, then approves the English</h3>
              <p className="mt-2 text-muted-foreground">The camera page needs no sound. Before anything is sent, the signer sees what was understood, and can sign again, fix a word, or watch it signed back by an avatar.</p>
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

        {wrong && (
          <section className="grid gap-10 border-t py-14 lg:grid-cols-[1fr_27rem]" aria-labelledby="doubt-h">
            <div>
              <h2 id="doubt-h" className="max-w-xl text-3xl font-bold tracking-tight">The signer has the last word.</h2>
              <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted-foreground">
                On the right, the avatar was asked to sign <strong className="text-foreground">Friday</strong>. IRIS 5 read <strong className="text-foreground">Wednesday</strong>, at {Math.round((wrong.confidence ?? 0) * 100)}% confidence. The confidence score was also tested on clips of human signers (not shown here, see Privacy and limits):
                {heldOut && (
                  <>
                    {" "}
                    on clips it had never been tuned on, <strong className="text-foreground">{heldOut.errors - heldOut.flaggedErrors} of {heldOut.errors}</strong> translations with a missing or wrong detail still scored high enough to pass.
                  </>
                )}{" "}
                So nothing here treats a high score as proof.
              </p>
              <ul className="mt-6 space-y-3 text-lg">
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>The signer sees the English, and can watch it signed back, before anything is sent. A wrong day gets fixed by the person who knows.</span>
                </li>
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>Days, times, amounts, phone numbers and addresses are marked on both sides, and the video stays next to the text.</span>
                </li>
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>Every ASL reply is read back by IRIS 5 before the customer is shown the video. If a day or a number does not come back, staff and the customer are both told which one. The written reply is never held.</span>
                </li>
                <li className="flex gap-3">
                  <span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-teal" />
                  <span>
                    Small videos are enlarged in the browser first. Sent as they were, {small.small.gotText} of {small.small.runs} test runs returned any text. Enlarged, {small.enlarged.gotText} of {small.enlarged.runs} did.
                  </span>
                </li>
              </ul>
              <p className="mt-6 text-sm text-muted-foreground">
                Every number on this page comes from{" "}
                <a href="https://github.com/satanrayshe/leave-a-sign/blob/main/eval/RESULTS.md" className="underline underline-offset-2">
                  the test results in the repository
                </a>
                , misses included.
              </p>
            </div>
            <figure className="self-start rounded-2xl border-2 border-flag bg-card p-3">
              <video src="/samples/v01.mp4#t=1.2" muted loop playsInline controls preload="metadata" className="aspect-[16/9] w-full rounded-xl bg-foreground object-contain" aria-label="The Sign-Speak avatar signing a message about moving an appointment" />
              <div className="px-2 pb-1 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What the avatar was asked to sign</p>
                <p className="mt-0.5 leading-relaxed text-muted-foreground">{wrong.script}</p>
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What IRIS 5 Gaze read</p>
                <p className="mt-0.5 text-lg leading-relaxed">
                  <Marked text={wrong.text} marks={wrong.details.map((d) => d.text)} />
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2.5 text-sm">
                  <Confidence value={wrong.confidence} />
                  <span className="inline-flex items-center gap-1.5 font-semibold text-flag-ink">
                    <TriangleAlert aria-hidden className="size-4" /> {wrong.details.length} details to verify
                  </span>
                </div>
              </div>
              <figcaption className="px-2 pb-1 pt-2 text-xs text-muted-foreground">A computer-generated signer. No person appears in this clip.</figcaption>
            </figure>
          </section>
        )}

        <section className="border-t py-14" aria-labelledby="why-h">
          <h2 id="why-h" className="text-3xl font-bold tracking-tight">Why a message line</h2>
          <div className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
            <p className="text-lg leading-relaxed text-muted-foreground">
              Reaching a business is not the same as getting served. In a call audit of <strong className="text-foreground">445 Idaho clinics</strong>, simulated patients who could hear were offered a new-patient appointment <strong className="text-foreground">64.4%</strong> of the time and simulated patients who were deaf <strong className="text-foreground">49.1%</strong>. The deaf callers also asked for an interpreter at the visit. The study measures access to appointments, not relay calls.
              <a href="https://doi.org/10.1001/jamanetworkopen.2020.32207" className="ml-1 whitespace-nowrap text-sm underline underline-offset-2">
                Schniedewind et al., JAMA Network Open, 2021
              </a>
            </p>
            <p className="text-lg leading-relaxed text-muted-foreground">
              Leaving a voicemail through a relay interpreter puts the message in someone else&apos;s words. Signed video mail works between people who sign. A front desk that does not sign usually has no way to take a signed message. What is left is email and web forms, which ask the customer to write in English. Here the customer signs, checks what was understood, and decides what is sent.
            </p>
          </div>
          <p className="mt-6 max-w-3xl text-lg leading-relaxed">
            Leave a Sign is for routine messages: move an appointment, ask about a bill, report a broken heater. It does not replace an interpreter for an appointment, a medical decision or anything urgent, and it says so to both sides.
          </p>
          <p className="mt-4 max-w-3xl rounded-xl border bg-card px-4 py-3 leading-relaxed text-muted-foreground">
            <strong className="text-foreground">Not yet tested with Deaf signers.</strong> This was built by a hearing developer from published research and from measurements of IRIS 5. Testing with Deaf signers comes before any real use, and the signer&apos;s side should change with what they say.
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
