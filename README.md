# Leave a Sign

**A message line a Deaf customer can sign to.** They record a message in ASL, see the English before it is sent, and get the answer back in ASL. The business gets an inbox it can read, sort and reply from.

![The desk inbox with a signed message open: the signer's video, the English with details marked, and the reply box](docs/screenshot.png)

<img src="docs/signer.png" alt="The customer's page on a phone: three steps, the instructions signed in ASL with the English beside each, the agreement and the camera button; and the review screen, where the English is shown with the days and times to check before anything is sent" width="560">

**Try it:** https://leave-a-sign.vercel.app (no sign-up; open a demo desk, or send a sample clip if you have no camera or do not sign)

Built for the IRIS 5 Hackathon (submission period 16 to 31 December 2026). The repository was started on 25 December 2026 and everything in it was written after that.

## The job

A clinic, a landlord or a pharmacy can be reached by phone or in written English. Getting through is not the same as getting served: in a call audit of 445 Idaho clinics, simulated patients who could hear were offered a new-patient appointment 64.4% of the time and simulated patients who were deaf 49.1%. The deaf callers also asked for an ASL interpreter at the visit, and 48.2% of their unsuccessful requests were tied to that ([Schniedewind, Lindsay and Snow, JAMA Network Open, 2021](https://doi.org/10.1001/jamanetworkopen.2020.32207)). The study measures access to appointments. It does not test relay calls or message lines. A voicemail left through a relay interpreter is in someone else's words. Signed video mail works between people who sign. A front desk that does not sign usually has no way to take a signed message; what is left is email and web forms, which ask the customer to write in English.

Leave a Sign takes over one whole job from the front desk: **receive a signed message, make sure it was understood, get it to the right person, and answer it in ASL.**

| Step | Who | What happens |
|---|---|---|
| 1 | Customer | Opens the business's link, agrees to Sign-Speak's end-user terms (its EULA and Privacy Policy, as its API terms ask; the server sends nothing to Sign-Speak without this), and records up to 45 seconds of ASL or uploads a video. No account and no sound. |
| 2 | IRIS 5 | Translates the video. Small videos are enlarged in the browser first, because IRIS 5 returns nothing for them otherwise. |
| 3 | Customer | Sees the English **before it is sent**. Days, times, amounts and numbers are marked. They can fix a word (the marks follow the fix), sign again, or watch the English signed back by the avatar. They can leave a name and a videophone number or email. If nothing could be read, they are told why and what to change. |
| 4 | Desk | The message arrives with its video, sorted by topic and urgency, sent to a department. The line does not take emergencies: a message that mentions one is put at the top with a warning not to handle it by message, staff see the contact the signer left, and the signer is told to text 911 or use relay. Doubtful translations are held for a check. |
| 5 | Staff | Read it, correct a sentence if the video says otherwise (the correction goes to Sign-Speak as feedback), add notes, reply. |
| 6 | IRIS 5 | Reads the ASL reply video back before the customer is shown it. If a day or a number did not survive, staff and the customer are both told which one. |
| 7 | Customer | Gets the written reply within a few seconds on the open page, and the ASL video once it has been checked. The page asks every 6 seconds for the first minute, then less often, and after ten minutes it stops and shows a "Check for a reply" button. |
| 8 | Desk | History for every message, export (text, captions, CSV, JSON), hold-to-delete, and a usage meter. |

## What was measured

All numbers come from `eval/RESULTS.md`, which is generated from the raw API responses in `eval/runs/` by `npm run eval:score`. CI fails if the file and the runs disagree. The held-out, tuning, small-frame and damaged-recording rows were measured on clips cut from two USDA ASL videos. Those clips are not in this repository or on the site, because the presenters were not asked ([`CLIPS.md`](CLIPS.md)); the raw responses are, so every number can still be recomputed, and `node eval/make-clips.mjs` rebuilds the clips from the sources. Grading is strict: a run counts as correct only if every fact a member of staff would act on is present and nothing contradicts it. The misses are listed run by run at the end of that file.

"Naive" is the obvious integration: send the video to IRIS 5 once and show what comes back.

| Situation | Naive | Leave a Sign | Runs |
|---|---|---|---|
| Video from a low-resolution camera (480 or 640 px wide), read by IRIS 5 Glance | Text came back in 5 of 30 runs; strictly correct in 0 of 30 | Enlarged in the browser first: text in 30 of 30; strictly correct in 12 of 30 | Glance, 6 clips x 5 repeats |
| Clean video, held-out clips | IRIS 5 Glance: strictly correct in 28 of 60 (5 to 6 of 12 per repeat) | IRIS 5 Gaze by default: 35 of 60 (6 to 8 of 12 per repeat) | 12 clips x 5 repeats |
| Translation with a missing or wrong detail, held-out clips | Shown as it is: 24 of 24 with no warning | Confidence gate holds 5 of 24. The other 19 score as high as correct runs, so every message also goes back to the signer for approval, with details marked | Gaze, 12 clips x 5 |
| Unreadable recording (dark, blurred, far away, frozen, 4 frames a second) | Empty text or a failed job, 5 of 5 clips | Nothing is sent; the signer gets lighting and framing advice and can sign again or type | 5 clips x 5 repeats |
| ASL reply signed by the avatar, read back by IRIS 5 Glance | Sent unchecked: 4 of 6 replies came back missing a day, a time or a number | All 4 flagged with the detail named, to staff and to the customer, before the video is shown; the written reply is never held. A fifth reply (`r03`) also lost "AM" and was not flagged: the check passes a time whose numbers came back | 6 replies x 1 |

Three findings shaped the product:

1. **Confidence finds few omissions.** On held-out clips, taking both tiers together (Gaze and Glance, 120 runs), the median confidence of runs with a strict error was 0.987, and of correct runs 0.980. Of the 41 error runs that only left a detail out, the gate held 1; of the 15 with a wrong statement it held 9, all from one garbled clip (section 2 of the results). Catching garbled output is all the gate is used for. Review by the signer, marked details and the video beside the text do the rest, and marking has a limit of its own: of the 42 Gaze and avatar runs with a strict error, 29 only leave something out, and a mark cannot point at what is not there. How many errors signers catch at that step is not measured here: that needs Deaf participants.
2. **Frame size decides whether anything comes back.** The same clips that returned nothing at 480 px wide translated once enlarged to 1280. The recorder and the uploader do this in the browser.
3. **Browser recordings are rejected as they are.** Chrome's MediaRecorder writes WebM with no duration, and the API answers `unsupported_media`. The recorder writes the duration into the file before upload (`lib/webm.ts`).

Things I tried and removed because they did not hold up (a second reading, a cross-check between model tiers, a fallback to `slr.4.md` that invented text for a dark video) are in section 7 of the results.

## Where IRIS 5 and the rest of the Sign-Speak API fit

| Call | Used for | Code |
|---|---|---|
| `POST /v1/sign/translations` with `iris.5.gaze` | Every incoming message. Input by URL (a short-lived link to the private video). Desk vocabulary goes in `hint`. | `lib/service.ts`, `lib/signspeak.ts` |
| `GET /v1/sign/translations/{id}` | Polled by the server; sentences are rebuilt from segments with their timestamps so staff can jump to that part of the video. | `lib/pipeline/postprocess.ts` |
| `iris.5.glance` | One retry when a Gaze job fails for a reason that is not about the file, and the read-back of ASL replies. | `lib/pipeline/ladder.ts`, `lib/pipeline/readback.ts` |
| `POST /v1/sign/generations` with `slg.3.md` | ASL replies, and "watch it signed back" for the signer. | `lib/service.ts` |
| `POST /v1/feedback` | A staff correction to a sentence is sent back against that segment. | `lib/service.ts` (`correctSentence`) |
| `GET /v1/usage` | Usage meter in the desk, and the spending cap that stops live calls. | `lib/budget.ts` |

Every billable `POST` (translations and generations) carries an idempotency key, so a retry cannot bill twice. 429, 500 and 503 are retried with backoff; file errors are not. The API key stays on the server.

## Judging criteria and where to look

| Criterion | Evidence | Where |
|---|---|---|
| Impact on the Deaf community (30%) | The signer approves the English before anything is sent, can sign again, gets replies in ASL that were checked first, and their video always travels with the text. An unsent recording is deleted. Need cited above. | `components/app/signer.tsx`, `lib/pipeline/triage.ts`, `/about` on the live site |
| Technical implementation (25%) | Live site on the real API; typed client with retries and idempotency; append-only event log with versioned writes; 159 tests; CI on Linux; raw responses for 428 evaluation runs. | `lib/signspeak.ts`, `lib/threads.ts`, `tests/`, `.github/workflows/ci.yml`, `eval/runs/` |
| Innovation (20%) | Read-back of ASL replies through IRIS 5; enlarging small videos; a confidence gate whose limits are measured instead of assumed. | `lib/pipeline/readback.ts`, `lib/enlarge.ts`, `lib/pipeline/gate.ts`, `eval/RESULTS.md` |
| Accessibility and UX (15%) | The three main instructions are signed in ASL on the signer's page, with the English beside each (`lib/instructions.ts`; read-back in section 8 of the results); no sound anywhere; videos shown whole, never cropped; Atkinson Hyperlegible; large targets; keyboard operable including hold-to-delete; animations off and no autoplay under reduced motion; phone and desktop layouts. | `components/app/signed-instructions.tsx`, `app/globals.css`, `components/app/hold-button.tsx`, `components/app/recorder.tsx`, `components/app/quiet-video.tsx` |
| Demonstration (10%) | A full live run on the deployed site, recorded as the message's own history; video linked from the submission. | `docs/live-run.json` |

## Run it

Replay mode needs no key and no account. It serves recorded IRIS 5 responses for the sample clips, so the whole flow can be clicked through. Timed from a clean clone on a laptop with an empty npm cache: clone 5 s, `npm ci` 46 s, first page 3 s after `npm run dev`, so about a minute in all. With a warm cache `npm ci` took 19 s.

```bash
git clone https://github.com/satanrayshe/leave-a-sign
cd leave-a-sign
npm ci
npm run dev        # http://localhost:3000
```

With a Sign-Speak key, your own recordings are translated live:

```bash
cp .env.example .env.local   # put the key in SIGN_SPEAK_API_KEY
npm run dev
```

Checks:

```bash
npm test             # 159 tests: pipeline, exports, API client, the whole job against a scripted API
npm run lint
npm run typecheck
npm run eval:score   # rebuilds eval/RESULTS.md from eval/runs
npm run build
```

Requires Node 20.9 or newer (CI runs on 22).

## How it is built

- **Next.js App Router** on Vercel. Server routes hold the key and do all Sign-Speak calls.
- **Storage** is one JSON document per desk, holding its settings and an append-only event log, in private Vercel Blob storage (`lib/store/blob.ts`), or on disk for development and tests (`lib/store/fs.ts`). A write names the version it was based on and is refused if the document has changed since, so two people writing at once cannot lose each other's change. Nothing lists the store, and an open page asks less and less often and then stops: the free storage plan counts operations, and `tests/service.test.ts` holds a whole visitor journey to at most 13 writes. If the store refuses requests, the site says so, turns recording off, and keeps the sample messages working from the recordings in the repository (`lib/store/standby.ts`). A message's state is rebuilt from its events by a pure reducer (`lib/threads.ts`), which is what the History panel shows.
- **Videos** go from the browser straight to private storage through a short-lived upload link, and are read through short-lived links.
- **Pipeline** (`lib/pipeline/`): sentence building, gate, retry rule, sorting, details to verify, plain-language check for replies, read-back.
- **Design**: navy on warm paper, the turquoise and yellow of the Deaf flag for "signed" and "check", red only for recording and deleting. Components from shadcn/ui.

## Cost and limits on the demo

Spend is read from `GET /v1/usage` before every paid call.

The public demo runs on a fixed prepaid credit, so: sample clips answer with recorded responses unless you tick "run live"; each visitor gets 8 live translations and 8 ASL videos a day; the server stops making paid calls after at most 4 credits a day, and shares what is left over the days until judging ends (`lib/budget.ts`). Recordings and uploads are limited to 45 seconds and 20 MB, and the server reads the length from the file before any paid call.

## Limits

- Three instructions on the signer's page are signed (how to record, check the English before sending, not for emergencies). The avatar signs them, and no fluent signer has checked the clips yet; the page says so, and the English is always shown beside them. IRIS 5 read all three back with their facts intact (section 8 of the results), which says the model can read them, and nothing about how natural they look to a Deaf signer. The rest of the page is in written English.
- Emergency detection is a word list. It is wide on purpose and it will still miss some. The signer's page says at the top that the line is not for emergencies.
- No Deaf signer has tested this yet. It was built by a hearing developer who does not sign, from published research and from measurements. That testing is the first thing it needs, and the signer's side of the design should change with what it finds.
- The human-signer test clips are two presenters in studio lighting, on one topic (food safety). The clips themselves are not shown or in the current files, because the presenters were not asked; only the responses IRIS 5 gave for them are. The everyday messages, and every clip on the site, are signed by an avatar. Numbers for home lighting, other signers and other topics are not known.
- References for the human-signer clips come from the videos' English voiceover, which is not a word-for-word match for the ASL. This makes the grading harsher, equally for every method compared.
- IRIS 5 output changes between runs of the same video. Every headline number uses 5 repeats; the read-back table and a few noted rows use one.
- The demo's desk link is a secret URL and has no login. A real deployment needs staff accounts.
- It is for routine messages. It does not replace an interpreter for a medical, legal or urgent conversation, and it says so when it sees one.

## Clips and licences

Code: MIT (`LICENSE`). Every video clip in this repository, on the site and in the demo video is signed by the Sign-Speak avatar. The accuracy tests also used clips from two USDA ASL videos that Wikimedia Commons lists as public domain. The presenters were not asked, so those clips are not shown or in the current files. [`CLIPS.md`](CLIPS.md) has the sources, every change made, and how to rebuild them.
