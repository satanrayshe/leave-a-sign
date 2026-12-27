/**
 * Sample clips, so the line and the desk can be tried without signing.
 *
 * Every sample is an everyday customer message written in English for this demo and signed by
 * the Sign-Speak signing avatar. No person appears in any of them. Two were darkened or cropped
 * afterwards to show what happens with a poor recording. The interface says so wherever one is shown.
 *
 * The accuracy tests in eval/RESULTS.md also used clips of human presenters. Those clips are
 * not in this repository or on the site (CLIPS.md says why and how to rebuild them).
 */
import type { SampleInfo } from "./threads";

const AVATAR = { publisher: "Sign-Speak signing avatar", licence: "Computer-generated signing, made with the Sign-Speak API", page: "https://www.sign-speak.com", signer: "avatar" as const };

export interface Sample extends SampleInfo {
  id: string;
  /** One line telling a visitor what this clip demonstrates. */
  shows: string;
  seconds: number;
  /** Appears in a new desk's inbox as an already-sent message. */
  seeded: boolean;
  /** In the seeded inbox, the signer corrected this word before sending: [as read by IRIS 5, as signed]. */
  fix?: [string, string];
}

export const SAMPLES: Sample[] = [
  { id: "v01", title: "Move my appointment", shows: "IRIS 5 reads Friday as Wednesday at 98% confidence. Only the signer can fix that", seconds: 4, seeded: true, fix: ["Wednesday", "Friday"], ...AVATAR, script: "Hello. I need to move my appointment from Tuesday to Friday at 3 PM. Thank you." },
  { id: "v04", title: "I need help now", shows: "\"Chest pain\" came back as \"I'm in pain\". It is still flagged, and the signer is sent to 911", seconds: 4, seeded: true, ...AVATAR, script: "I have chest pain and I feel dizzy. I need help now." },
  { id: "v02", title: "A bill that looks wrong", shows: "A clear message with an amount to verify", seconds: 5, seeded: true, ...AVATAR, script: "I got a bill for 240 dollars. I think it is wrong. I already paid last month." },
  { id: "v03", title: "Broken heater", shows: "A repair request, sent to maintenance", seconds: 5, seeded: true, ...AVATAR, script: "The heater in my apartment is broken. It has been cold for two days. Please send someone." },
  { id: "v05-hands-cut", title: "Camera too high", shows: "Only the head is in frame. IRIS 5 wrote a different sentence at 82% confidence, so it is held for a check", seconds: 5, seeded: true, ...AVATAR, script: "My medicine will run out tomorrow. I need a refill. My pharmacy is on Oak Street.", note: "Cropped for this demo so that only the avatar's head is in frame." },
  { id: "v05", title: "Medicine running out", shows: "A same-day request", seconds: 5, seeded: false, ...AVATAR, script: "My medicine will run out tomorrow. I need a refill. My pharmacy is on Oak Street." },
  { id: "v03-dark", title: "Room too dark", shows: "Nothing is recognized, so nothing is sent and the signer gets advice", seconds: 5, seeded: false, ...AVATAR, script: "The heater in my apartment is broken. It has been cold for two days. Please send someone.", note: "Darkened for this demo." },
];

export const sampleById = (id: string) => SAMPLES.find((s) => s.id === id);
