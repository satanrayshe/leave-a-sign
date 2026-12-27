import type { SampleInfo } from "@/lib/threads";

/** Says plainly where a sample clip came from and what the avatar was asked to sign. */
export function SampleCredit({ sample }: { sample: SampleInfo }) {
  return (
    <p className="mt-3 rounded-lg bg-muted p-2.5 text-xs leading-relaxed text-muted-foreground">
      {sample.signer === "avatar" ? (
        <>
          Sample message. It was written in English for this demo and the Sign-Speak avatar signed it, so no person appears in this video. The script was: <span className="font-medium text-foreground">“{sample.script}”</span>
          {sample.note ? <> {sample.note}</> : null}
        </>
      ) : (
        <>
          This sample clip is no longer part of the demo, so its video does not play.
        </>
      )}
    </p>
  );
}
