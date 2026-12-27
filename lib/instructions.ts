/**
 * The signer's instructions, signed by the Sign-Speak avatar. Each clip was made from the
 * English shown with it and read back through IRIS 5; only clips whose read-back kept
 * every listed fact are here (eval/instructions/, section 8 of eval/RESULTS.md).
 * No fluent signer has checked them, and the page says so.
 */
export interface Instruction {
  id: string;
  title: string;
  /** The English the clip was signed from. Always shown next to the clip. */
  text: string;
  video: string;
  poster: string;
}

export const INSTRUCTIONS_LABEL = "Signed by an avatar. Not yet checked by a fluent signer.";

export const INSTRUCTIONS: Instruction[] = [
  { id: "i1", title: "How to record", text: "Show your face and your hands. Use bright light. You have 45 seconds.", video: "/instructions/record.mp4", poster: "/instructions/record.jpg" },
  { id: "i2", title: "Before you send", text: "Check the English first. If it is wrong, fix a word or sign again. Then send.", video: "/instructions/check.mp4", poster: "/instructions/check.jpg" },
  { id: "i3", title: "Emergencies", text: "This is not for emergencies. For an emergency, text 911.", video: "/instructions/emergency.mp4", poster: "/instructions/emergency.jpg" },
];
