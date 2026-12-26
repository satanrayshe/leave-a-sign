/**
 * Sample clips, so the line and the desk can be tried without signing.
 *
 * Two kinds, always labelled in the interface:
 *  - "avatar": an everyday customer message written in English for this demo and signed by the
 *    Sign-Speak signing avatar. No person appears in these. They show the job (appointments,
 *    bills, repairs) because no openly licensed videos of people signing such messages were found.
 *  - "person": a real signer, cut from a public-domain ASL video published by the
 *    U.S. Department of Agriculture. These are also the clips the numbers in eval/RESULTS.md come from.
 *
 * Sources and licences: eval/manifest.json and CLIPS.md.
 */
import type { SampleInfo } from "./threads";

const USDA = "USDA Food Safety and Inspection Service";
const PD = "Public domain (U.S. government work)";
const ECOLI = "https://commons.wikimedia.org/wiki/File:(ASL)_-_What_is_E._coli.webm";
const CAMPY = "https://commons.wikimedia.org/wiki/File:(ASL)_-_Campylobacter_2011.webm";
const AVATAR = { publisher: "Sign-Speak signing avatar", licence: "Computer-generated signing, made with the Sign-Speak API", page: "https://www.sign-speak.com", signer: "avatar" as const };
const PERSON = { publisher: USDA, licence: PD, signer: "person" as const };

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
  { id: "e10", title: "Opening hours and a phone number", shows: "A real signer: times and a phone number to verify", seconds: 19, seeded: true, ...PERSON, page: ECOLI },
  { id: "v03", title: "Broken heater", shows: "A repair request, sent to maintenance", seconds: 5, seeded: true, ...AVATAR, script: "The heater in my apartment is broken. It has been cold for two days. Please send someone." },
  { id: "x04", title: "Is the meat cooked?", shows: "A real signer: the meaning comes out wrong, and it is held for a check", seconds: 5, seeded: true, ...PERSON, page: ECOLI },
  { id: "e09", title: "The two-hour rule", shows: "A real signer: \"hot weather\" is read as \"winter\" at 92% confidence", seconds: 21, seeded: false, ...PERSON, page: ECOLI },
  { id: "v05", title: "Medicine running out", shows: "A same-day request", seconds: 5, seeded: false, ...AVATAR, script: "My medicine will run out tomorrow. I need a refill. My pharmacy is on Oak Street." },
  { id: "e01", title: "What is E. coli?", shows: "A real signer: a correct translation that IRIS 5 was unsure of, so it is held for a check", seconds: 11, seeded: false, ...PERSON, page: ECOLI },
  { id: "h02-hands-cut", title: "Camera too high", shows: "Hands out of frame: three wrong words, held back", seconds: 10, seeded: false, ...PERSON, page: ECOLI, note: "Cropped for this demo so only the signer's head is in frame." },
  { id: "h01-dark", title: "Room too dark", shows: "Nothing is recognized, so nothing is sent", seconds: 12, seeded: false, ...PERSON, page: ECOLI, note: "Darkened for this demo." },
  { id: "h05-blur", title: "Smeared lens", shows: "Nothing is recognized: the signer gets advice instead", seconds: 13, seeded: false, ...PERSON, page: CAMPY, note: "Blurred for this demo." },
];

export const sampleById = (id: string) => SAMPLES.find((s) => s.id === id);
