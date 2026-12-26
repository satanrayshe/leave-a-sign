# Video clips: where they come from and what was done to them

Nobody connected with this project appears in any clip. This file records every source, its
licence, and each change made to it. The machine-readable version is `eval/manifest.json`.

## 1. Real signers: USDA Food Safety and Inspection Service

| Source video | Publisher | Licence | Page |
|---|---|---|---|
| "(ASL) - What is E. coli?" | U.S. Department of Agriculture, Food Safety and Inspection Service | Public domain: a work of the U.S. federal government (17 U.S.C. 105) | https://commons.wikimedia.org/wiki/File:(ASL)_-_What_is_E._coli.webm |
| "(ASL) - Campylobacter" (2011) | U.S. Department of Agriculture, Food Safety and Inspection Service | Public domain: a work of the U.S. federal government (17 U.S.C. 105) | https://commons.wikimedia.org/wiki/File:(ASL)_-_Campylobacter_2011.webm |

The signers are presenters in official public-information videos. They are not customers of
anyone, they did not take part in this project, and nothing here should be read as their
endorsement of it.

What was changed:

- **Cut** into clips of 2 to 21 seconds. Start and end times for each clip are in `eval/manifest.json`.
- **Captions covered.** The originals have English captions burned into the bottom of the
  picture. Every clip has the bottom fifth blacked out, so the model reads only the signing.
- **Sound removed.** The originals have an English voiceover. The clips are silent.
- **Damaged on purpose** (the eight `h..` clips and three samples in the app): darkened,
  cropped so the hands leave the frame, shrunk, blurred, reduced to 4 frames a second, or
  frozen. The exact ffmpeg filter for each is in the manifest. These exist to show what
  happens with a poor recording.
- **Shrunk and enlarged** (the `small` and `enlarged` clips): scaled down to 480 or 640
  pixels wide, and scaled back up to 1280, to test the effect of frame size.

`eval/make-clips.mjs` downloads the two source videos and rebuilds every clip from the manifest.

## 2. Everyday messages: Sign-Speak avatar

I could not find openly licensed videos of people signing everyday customer messages. The
five `v..` clips were made for this project: I wrote a short English message and asked the Sign-Speak
API (`POST /v1/sign/generations`, model `slg.3.md`) to sign it. They are computer-generated.
No person appears in them. The scripts and generation ids are in `eval/manifest.json`, and
the app shows the script next to each of these clips.

An avatar is not a Deaf signer. Results on these clips say how IRIS 5 reads the avatar, and
nothing about how it reads a person signing the same message.

## 3. Videos sent by visitors

Videos recorded or uploaded in the app are stored privately, are not part of this
repository, and are deleted when the desk deletes the message. See the Privacy page of the app.
