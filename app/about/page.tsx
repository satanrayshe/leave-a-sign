import { SIGN_SPEAK_EULA, SIGN_SPEAK_PRIVACY } from "@/lib/terms";
import Link from "next/link";
import type { Metadata } from "next";
import { Hand } from "lucide-react";
import { BUDGET } from "@/lib/budget";
import { LIMITS } from "@/lib/limits";
import { SAMPLES } from "@/lib/samples";

export const metadata: Metadata = { title: "Privacy and limits" };

export default function About() {
  const sources = [...new Map(SAMPLES.filter((s) => s.signer === "person").map((s) => [s.page, s])).values()];
  return (
    <div className="mx-auto w-full max-w-2xl flex-1 px-5 pb-20 sm:px-8">
      <header className="flex h-16 items-center">
        <Link href="/" className="flex items-center gap-2.5 text-lg font-bold">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-md bg-teal text-foreground">
            <Hand className="size-4.5" />
          </span>
          Leave a Sign
        </Link>
      </header>
      <main id="main" className="space-y-10 pt-6 text-lg leading-relaxed">
        <h1 className="text-4xl font-bold tracking-tight">Privacy and limits</h1>

        <section aria-labelledby="p1">
          <h2 id="p1" className="text-2xl font-bold">What happens to a video</h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>
              Before recording, the signer agrees to Sign-Speak&apos;s{" "}
              <a href={SIGN_SPEAK_EULA} className="underline underline-offset-4">End User License Agreement</a> and{" "}
              <a href={SIGN_SPEAK_PRIVACY} className="underline underline-offset-4">Privacy Policy</a>, because the video is sent to Sign-Speak. The person who opens a desk agrees to the same. The server sends nothing to Sign-Speak without it.
            </li>
            <li>Only video is recorded. The microphone is never requested.</li>
            <li>The recording goes straight from the browser to private storage. It has no public address.</li>
            <li>Sign-Speak receives a link that expires after 15 minutes, translates the video, and returns English text. Sign-Speak keeps job results for 30 days under its own terms.</li>
            <li>Nothing reaches the desk until the signer presses send.</li>
            <li>The signer can add a name and a videophone number or email. Both are optional, are shown only to the desk, and are deleted with the message.</li>
            <li>If the signer chooses to sign again or goes back without sending, that video and its translation are deleted at once. A recording left unsent for 24 hours is deleted the next time the desk or its link is used.</li>
            <li>Staff can delete a message. That removes the video, the text and the history from storage at once.</li>
            <li>There are no accounts and no tracking. A desk is reached by its private link, and the address of the visitor is stored only as a one-way hash to count the daily allowance.</li>
          </ul>
        </section>

        <section aria-labelledby="p2">
          <h2 id="p2" className="text-2xl font-bold">What this is not</h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>It is not an interpreter. Machine translation of ASL makes mistakes, including confident ones. For the appointment itself, and for medical or legal decisions, use a qualified interpreter. This line is for the messages around it, such as moving the time.</li>
            <li>It is not for emergencies, and Sign-Speak&apos;s terms do not allow its use for medical ones. A message that mentions one is not handled here: the signer is told to text 911 or call through a relay service, and staff are told to call back, not to answer by message.</li>
            <li>
              The confidence score is one number for a whole video and is not a probability. In my tests it dropped when a translation was garbled, and was usually still high when a detail was left out or swapped. That is why the signer approves the English, details are marked for checking, and the video is always shown beside the text.{" "}
              <a href="https://github.com/satanrayshe/leave-a-sign/blob/main/eval/RESULTS.md" className="underline underline-offset-4">
                Test results
              </a>
            </li>
            <li>The ASL replies are signed by an avatar. My read-back test found that a day or a number does not always survive, so every reply is sent as text too, and staff are warned when a detail did not come back.</li>
            <li>I am not Deaf, and no Deaf signer has tested this yet. That is the first thing it needs.</li>
            <li>IRIS 5 reads American Sign Language only.</li>
          </ul>
        </section>

        <section aria-labelledby="p3">
          <h2 id="p3" className="text-2xl font-bold">This demo</h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>Recordings can be up to {LIMITS.maxRecordSeconds} seconds and {Math.round(LIMITS.maxUploadBytes / 1024 / 1024)} MB.</li>
            <li>
              Each visitor gets {LIMITS.perVisitorPerDay.translate} live translations and {LIMITS.perVisitorPerDay.generate} ASL videos a day, and the demo as a whole stops making paid Sign-Speak calls after at most {BUDGET.dailyCredits} credits a day. The credit that is left is shared over the days until judging ends, so the daily amount can be lower. The sample messages use recorded IRIS 5 responses, so they always work.
            </li>
            <li>Demo desks use a private link instead of staff sign-in. Anyone with the link can read that desk.</li>
            <li>Demo data is deleted after the judging period.</li>
          </ul>
        </section>

        <section aria-labelledby="p4">
          <h2 id="p4" className="text-2xl font-bold">Sample clips</h2>
          <p className="mt-3">
            <strong>Real signers.</strong> Cut from ASL videos published by the U.S. Department of Agriculture. Wikimedia Commons lists them as public domain, as works of the U.S. federal government. I have not confirmed that with USDA, and the presenters were not asked about this use. The burned-in English captions are covered, so the model reads only the signing. Three clips were also darkened, cropped or blurred for this demo to show what happens with a poor recording. The signers are USDA presenters; they are not customers of anyone and have nothing to do with this project.
          </p>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            {sources.map((s) => (
              <li key={s.page}>
                <a href={s.page} className="underline underline-offset-4">
                  {s.page.split("File:")[1]?.replace(/_/g, " ")}
                </a>
                , {s.publisher}. {s.licence}.
              </li>
            ))}
          </ul>
          <p className="mt-3">
            <strong>Everyday messages.</strong> I could not find openly licensed videos of people signing things like &ldquo;please move my appointment&rdquo;. So I wrote five such messages in English and had the Sign-Speak avatar sign them. No person appears in those clips, and the interface says so wherever one is shown.
          </p>
          <p className="mt-3">The ASL reply videos and the three instruction clips on the signer&apos;s page are also signed by the Sign-Speak avatar. No fluent signer has checked the instruction clips yet, and the English is always shown beside them.</p>
        </section>
      </main>
    </div>
  );
}
