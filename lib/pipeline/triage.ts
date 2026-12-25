/**
 * Sorting a message for the desk: what it is about, how soon it needs a person,
 * and which details staff should verify against the video before acting.
 * Rules over the English text, so every decision can be explained.
 */
export type Topic = "appointment" | "billing" | "prescription" | "order" | "repair" | "complaint" | "health" | "question" | "other";
export type Urgency = "emergency" | "today" | "routine";

export interface Detail {
  kind: "email" | "link" | "time" | "date" | "money" | "phone" | "amount" | "number";
  text: string;
  index: number;
}

export interface Triage {
  topic: Topic;
  urgency: Urgency;
  department: string;
  /** Why the urgency was chosen, shown to staff. */
  because: string[];
  details: Detail[];
  /** True when the message should go to a live interpreter or relay call instead of an async reply. */
  needsLiveHelp: boolean;
}

export const TOPIC_LABEL: Record<Topic, string> = {
  appointment: "Appointment",
  billing: "Billing",
  prescription: "Prescription",
  order: "Order or delivery",
  repair: "Repair",
  complaint: "Complaint",
  health: "Health and safety",
  question: "Question",
  other: "Other",
};

export const DEFAULT_DEPARTMENTS: Record<Topic, string> = {
  appointment: "Front desk",
  billing: "Billing",
  prescription: "Pharmacy",
  order: "Front desk",
  repair: "Maintenance",
  complaint: "Manager",
  health: "Clinical team",
  question: "Front desk",
  other: "Front desk",
};

const TOPIC_WORDS: Array<[Topic, RegExp]> = [
  ["prescription", /\b(prescriptions?|refills?|medications?|medicines?|pharmac(?:y|ist)|pills?|dos(?:e|age)|inhaler|insulin)\b/i],
  ["appointment", /\b(appointments?|reschedul\w*|schedul\w*|book(?:ing)?|cancel\w*|check[- ]?up|interpreter)\b/i],
  ["billing", /\b(bills?|billing|invoice|charged?|payments?|pay|refunds?|insurance|co-?pay|receipt|overcharg\w*|\$\d)/i],
  ["order", /\b(orders?|deliver\w*|shipping|shipped|package|tracking|pick ?up|return(?:ed|s)?)\b/i],
  ["repair", /\b(repairs?|broken|leak\w*|fix(?:ed)?|heater|heating|plumb\w*|landlord|maintenance|not working|power is out)\b/i],
  ["complaint", /\b(complain\w*|unhappy|rude|unacceptable|disappointed|ignored|refused|discriminat\w*)\b/i],
  ["health", /\b(sick|illness|symptoms?|fever|pain|diarrhea|infection|bacteria|allerg\w*|food safety|foodborne|contaminat\w*|doctor|nurse|kidney|blood)\b/i],
  ["question", /\?|\b(what|when|where|how|why|who|can you|could you|do you)\b/i],
];

const EMERGENCY = /\b(emergency|can(?:no|')t breathe|not breathing|chest pain|unconscious|overdos\w*|suicid\w*|kill myself|heavy bleeding|bleeding (?:a lot|badly)|gas leak|smell(?:s|ing)? gas|fire|stroke|seizure|911|help (?:me )?(?:right )?now)\b/i;
const TODAY = /\b(urgent\w*|asap|as soon as possible|right away|right now|immediately|today|tonight|this morning|this afternoon|ran out|run out|out of (?:my )?(?:medication|medicine|pills|insulin)|locked out|no heat|no water|getting worse|severe)\b/i;

const DETAIL_PATTERNS: Array<[Detail["kind"], RegExp]> = [
  ["phone", /(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g],
  ["money", /\$\s?\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:dollars?|cents?)\b/gi],
  ["email", /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g],
  ["link", /\b(?:https?:\/\/|www\.)[\w-]+(?:\.[\w-]+)+(?:\/[^\s,;)]*)?|\b[\w-]+\.(?:gov|com|org|net|edu)\b/gi],
  ["time", /\b\d{1,2}(?::\d{2})?\s?(?:a\.m\.|p\.m\.|am\b|pm\b)|\b\d{1,2}:\d{2}\b|\b(?:noon|midnight)\b|\bfrom \d{1,2} to \d{1,2}\b/gi],
  ["date", /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(?:tomorrow|yesterday|next week|this week|last week)\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? \d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/gi],
  ["amount", /\b\d+(?:\.\d+)?\s?(?:mg|ml|mcg|degrees?|°\s?[FC]?|percent|%|hours?|minutes?|days?|weeks?|months?|years?|times?|tablets?|pills?)\b/gi],
  ["amount", /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half an?)[- ](?:hours?|minutes?|days?|weeks?|months?|years?|times?|tablets?|pills?)\b/gi],
  ["number", /\b\d+(?:[.,:]\d+)*\b/g],
];

/** Numbers, times, dates and amounts: the parts of a message where a wrong word costs the most. */
export function findDetails(text: string): Detail[] {
  const taken: Array<[number, number]> = [];
  const out: Detail[] = [];
  for (const [kind, pattern] of DETAIL_PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      taken.push([start, end]);
      out.push({ kind, text: m[0], index: start });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

export function triage(text: string, departments: Partial<Record<Topic, string>> = {}): Triage {
  const topic = TOPIC_WORDS.find(([, re]) => re.test(text))?.[0] ?? "other";
  const because: string[] = [];
  let urgency: Urgency = "routine";
  const emergency = text.match(EMERGENCY);
  const today = text.match(TODAY);
  if (emergency) {
    urgency = "emergency";
    because.push(`mentions "${emergency[0].toLowerCase()}"`);
  } else if (today) {
    urgency = "today";
    because.push(`mentions "${today[0].toLowerCase()}"`);
  }
  return {
    topic,
    urgency,
    department: departments[topic] ?? DEFAULT_DEPARTMENTS[topic],
    because,
    details: findDetails(text),
    needsLiveHelp: urgency === "emergency",
  };
}
