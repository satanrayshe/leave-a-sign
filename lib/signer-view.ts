/** Which screen the signer's page shows for a message. Kept apart from the component so it can be tested. */
export type SignerScreen = "opening" | "translating" | "review" | "sent";

export function signerScreen(s: { upload: number | null; thread: { stage: string; sent?: unknown } | null; startedHere: boolean }): SignerScreen {
  if (s.upload !== null) return "translating";
  // A saved link opens a message whose state is not known yet: it may have been sent days ago.
  if (!s.thread) return s.startedHere ? "translating" : "opening";
  if (s.thread.stage === "translating") return "translating";
  return s.thread.stage === "sent" && s.thread.sent ? "sent" : "review";
}

/** The 911 and relay notice stays with an emergency message after it is sent, not only while it is reviewed. */
export function showsEmergencyNotice(screen: SignerScreen, needsLiveHelp: boolean): boolean {
  return needsLiveHelp && (screen === "review" || screen === "sent");
}

/** One name per screen of the signer's page. A message's screens differ by stage. */
export function screenKey(view: string, screen: SignerScreen | null): string {
  return view === "thread" && screen ? `thread:${screen}` : view;
}

/** Whether keyboard focus should go to the new screen's heading. */
export function movesFocus(previous: string | null, next: string): boolean {
  return previous !== null && previous !== next;
}
