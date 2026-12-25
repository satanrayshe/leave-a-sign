/**
 * Sample clips, so the desk can be tried without signing. Every clip is cut from a
 * public-domain ASL video published by the U.S. Department of Agriculture.
 * Sources and licences: eval/manifest.json and CLIPS.md.
 */
import type { SampleInfo } from "./threads";

const USDA = "USDA Food Safety and Inspection Service";
const PD = "Public domain (U.S. government work)";
const ECOLI = "https://commons.wikimedia.org/wiki/File:(ASL)_-_What_is_E._coli.webm";
const CAMPY = "https://commons.wikimedia.org/wiki/File:(ASL)_-_Campylobacter_2011.webm";

export interface Sample extends SampleInfo {
  id: string;
  /** One line telling a visitor what this clip demonstrates. */
  shows: string;
  seconds: number;
  /** Appears in a new desk's inbox as an already-sent message. */
  seeded: boolean;
}

export const SAMPLES: Sample[] = [
  { id: "e10", title: "Hotline hours and phone number", shows: "A clear message with times and a phone number to verify", seconds: 19, seeded: true, publisher: USDA, licence: PD, page: ECOLI },
  { id: "e09", title: "The two-hour rule", shows: "The model is less sure, and one detail is wrong", seconds: 21, seeded: true, publisher: USDA, licence: PD, page: ECOLI },
  { id: "c03", title: "Symptoms and timing", shows: "A clear message about symptoms", seconds: 13, seeded: true, publisher: USDA, licence: PD, page: CAMPY },
  { id: "e01", title: "What is E. coli?", shows: "The translation stops mid-sentence", seconds: 11, seeded: true, publisher: USDA, licence: PD, page: ECOLI },
  { id: "c02", title: "Where the bacteria live", shows: "A clear two-sentence message", seconds: 15, seeded: false, publisher: USDA, licence: PD, page: CAMPY },
  { id: "h02-hands-cut", title: "Camera too high", shows: "Hands out of frame: three wrong words, held back", seconds: 10, seeded: false, publisher: USDA, licence: PD, page: ECOLI, note: "Cropped by us so only the signer's head is in frame." },
  { id: "h01-dark", title: "Room too dark", shows: "Nothing is recognized, so nothing is sent", seconds: 12, seeded: false, publisher: USDA, licence: PD, page: ECOLI, note: "Darkened by us." },
  { id: "h05-blur", title: "Smeared lens", shows: "Nothing is recognized: the signer gets advice instead", seconds: 13, seeded: false, publisher: USDA, licence: PD, page: CAMPY, note: "Blurred by us." },
];

export const sampleById = (id: string) => SAMPLES.find((s) => s.id === id);
