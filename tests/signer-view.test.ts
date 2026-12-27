import { describe, expect, it } from "vitest";
import { movesFocus, screenKey, showsEmergencyNotice, signerScreen } from "@/lib/signer-view";

describe("signerScreen", () => {
  it("shows a neutral opening screen for a saved link whose message has not loaded yet", () => {
    expect(signerScreen({ upload: null, thread: null, startedHere: false })).toBe("opening");
  });

  it("shows the translating screen while a message started on this page has not loaded yet", () => {
    expect(signerScreen({ upload: null, thread: null, startedHere: true })).toBe("translating");
  });

  it("shows the translating screen during an upload", () => {
    expect(signerScreen({ upload: 0.4, thread: null, startedHere: false })).toBe("translating");
  });

  it("shows the translating screen while the server says the message is being translated", () => {
    expect(signerScreen({ upload: null, thread: { stage: "translating", sent: false }, startedHere: false })).toBe("translating");
  });

  it("shows the conversation once the message is sent", () => {
    expect(signerScreen({ upload: null, thread: { stage: "sent", sent: true }, startedHere: false })).toBe("sent");
  });

  it("shows the review screen for a translated message that is not sent", () => {
    expect(signerScreen({ upload: null, thread: { stage: "review", sent: false }, startedHere: true })).toBe("review");
  });
});

describe("showsEmergencyNotice", () => {
  it("keeps the 911 and relay notice on the page after an emergency message is sent", () => {
    expect(showsEmergencyNotice("sent", true)).toBe(true);
  });

  it("shows the notice while the signer reviews an emergency message", () => {
    expect(showsEmergencyNotice("review", true)).toBe(true);
  });

  it("shows no notice for a routine message", () => {
    expect(showsEmergencyNotice("sent", false)).toBe(false);
    expect(showsEmergencyNotice("review", false)).toBe(false);
  });

  it("shows no notice before the words are known", () => {
    expect(showsEmergencyNotice("translating", true)).toBe(false);
    expect(showsEmergencyNotice("opening", true)).toBe(false);
  });
});

describe("moving keyboard focus when the signer's page changes screen", () => {
  it("leaves focus alone when the page first opens", () => {
    expect(movesFocus(null, "home")).toBe(false);
  });
  it("moves focus to the new heading when the screen changes", () => {
    expect(movesFocus("home", "camera")).toBe(true);
    expect(movesFocus("thread:translating", "thread:review")).toBe(true);
  });
  it("leaves focus alone while the same screen is redrawn", () => {
    expect(movesFocus("thread:review", "thread:review")).toBe(false);
  });
  it("names a message's screen by its stage, so translating and review are different screens", () => {
    expect(screenKey("thread", "translating")).not.toBe(screenKey("thread", "review"));
    expect(screenKey("home", "translating")).toBe(screenKey("home", "review"));
  });
});
