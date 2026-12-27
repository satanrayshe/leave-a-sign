# Video clips: where they come from and what was done to them

Every clip in this repository, on the site and in the demo video is signed by the Sign-Speak
avatar. No person appears in any of them. Nobody connected with this project appears in any clip.

The accuracy tests also used clips of two human presenters. Those clips are **not** in the
repository or on the site. Section 1 says why, and how to rebuild them. The machine-readable
record of every clip is `eval/manifest.json`.

## 1. Human signers: USDA Food Safety and Inspection Service (used for testing, not shown)

| Source video | Publisher | Licence | Page |
|---|---|---|---|
| "(ASL) - What is E. coli?" (2011) | U.S. Department of Agriculture, Food Safety and Inspection Service | Listed as public domain on Wikimedia Commons, as a work of the U.S. federal government (17 U.S.C. 105) | https://commons.wikimedia.org/wiki/File:(ASL)_-_What_is_E._coli.webm |
| "(ASL) - Campylobacter" (2011) | U.S. Department of Agriculture, Food Safety and Inspection Service | Listed as public domain on Wikimedia Commons, as a work of the U.S. federal government (17 U.S.C. 105) | https://commons.wikimedia.org/wiki/File:(ASL)_-_Campylobacter_2011.webm |

Both files are on Wikimedia Commons, copied there from the USDAFoodSafety YouTube channel,
and Commons lists them as public domain (checked on 28 December 2026). I have not confirmed
the status with USDA. I do not know who the presenters are, or whether they are USDA staff or
were hired for the videos, and they were not asked whether their signing may be used to test
or show this project.

The hackathon rules ask that any ASL video in a project is used with the consent or
authorization of the people in it. A public-domain listing covers copyright, and I do not
have the presenters' consent. So:

- Short clips cut from these two videos were sent to IRIS 5 to measure accuracy (the held-out,
  tuning, small-frame and damaged-recording results in `eval/RESULTS.md`).
- The clips were removed from the repository and the site on 28 December 2026. Earlier
  commits in the git history still contain them, and until that date the site showed seven
  of them as samples.
- What IRIS 5 returned for every clip is kept in `eval/runs/`, with the English reference
  for each clip in `eval/manifest.json`. `npm run eval:score` recomputes every number from
  those files without the videos.
- To rebuild the clips, run `node eval/make-clips.mjs` (needs ffmpeg). It downloads the two
  source videos from Wikimedia Commons and cuts each clip from the times and filters in the
  manifest. Rebuilt clips are ignored by git.

What the script does to the sources:

- **Cut** into clips of 2 to 21 seconds. Start and end times for each clip are in `eval/manifest.json`.
- **Captions covered.** The originals have English captions burned into the bottom of the
  picture. Every clip has the bottom fifth blacked out, so the model reads only the signing.
- **Sound removed.** The originals have an English voiceover. The clips are silent.
- **Damaged on purpose** (the eight `h..` clips): darkened, cropped so the hands leave the
  frame, shrunk, blurred, reduced to 4 frames a second, or frozen. The exact ffmpeg filter
  for each is in the manifest.
- **Shrunk and enlarged** (the `small` and `enlarged` clips): scaled down to 480 or 640
  pixels wide, and scaled back up to 1280, to test the effect of frame size.

## 2. Everyday messages: Sign-Speak avatar

I could not find openly licensed videos of people signing everyday customer messages. The
five `v..` clips were made for this project: I wrote a short English message and asked the Sign-Speak
API (`POST /v1/sign/generations`, model `slg.3.md`) to sign it. They are computer-generated.
No person appears in them. The scripts and generation ids are in `eval/manifest.json`, and
the app shows the script next to each of these clips.

Two samples on the site (`v03-dark`, `v05-hands-cut`) are these avatar clips darkened or
cropped with the same filters as the damaged test clips, to show what happens with a poor
recording. Each was run once on IRIS 5 Gaze; the responses are in `eval/runs/`.

The three instruction clips on the signer's page (`public/instructions/`) were made the same
way, from the English shown beside them. Scripts, the facts each had to carry and the IRIS 5
read-backs are in `eval/manifest.json` and `eval/instructions/`. No fluent signer has checked
them, and the page says so.

An avatar is not a Deaf signer. Results on these clips say how IRIS 5 reads the avatar, and
nothing about how it reads a person signing the same message.

## 3. Videos sent by visitors

Videos recorded or uploaded in the app are stored privately, are not part of this
repository, and are deleted when the desk deletes the message. See the Privacy page of the app.
