import type { SampleInfo } from "@/lib/threads";

/** Says plainly where a sample clip came from, and for avatar clips what was actually signed. */
export function SampleCredit({ sample }: { sample: SampleInfo }) {
  return (
    <p className="mt-3 rounded-lg bg-muted p-2.5 text-xs leading-relaxed text-muted-foreground">
      {sample.signer === "avatar" ? (
        <>
          Sample message. It was written in English for this demo and the Sign-Speak avatar signed it, so no person appears in this video. The script was: <span className="font-medium text-foreground">“{sample.script}”</span>
        </>
      ) : (
        <>
          Sample clip of a real signer, from “{sample.title}”, {sample.publisher}. {sample.licence}. {sample.note}{" "}
          <a href={sample.page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            Source
          </a>
        </>
      )}
    </p>
  );
}
