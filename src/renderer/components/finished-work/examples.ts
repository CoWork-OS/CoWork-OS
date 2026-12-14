// The same reasoning should transfer to a different project. Only the draft goes to the composer.
export const examples = [
  {
    id: "presentation",
    format: "Presentation",
    brief: "Can we place the April order?",
    assignment:
      "Maré Studio’s director has €240 for April supplies, including delivery. The supplier will hold four linen rolls at €36 each and three boxes of buttons at €28 each until Friday. Freight is unknown. We can request a quote by Thursday. Test a possible €18 delivery fee. Make three editable slides for the director with a recommendation, the maths and a plan if the quote is late.",
    lesson:
      "The director can act on the quote without another meeting. The slides give a price limit, a deadline and a fallback.",
    draft:
      "Prepare an editable presentation to help someone make a decision. Use my materials and ask only about missing options, evidence or audience details. Lead with the recommendation, show the calculation or tradeoff that could change it, then name the next step, owner and fallback. Keep each slide legible at a glance and check every rendered slide.",
  },
  {
    id: "spreadsheet",
    format: "Spreadsheet",
    brief: "What drove April’s sales growth?",
    assignment:
      "Make an editable workbook for Maré Studio. March and April sales in whole euros were 12,860 and 16,620 for linen, 9,340 and 9,510 for ceramics and 6,820 and 6,080 for glass. Compare the months, chart the lines and test whether sales would have grown without linen. Allow for incomplete figures.",
    lesson:
      "Uncheck “Include linen” and the trend reverses. The workbook keeps both comparisons beside the figures that explain them.",
    draft:
      "Build an editable spreadsheet comparing two periods. Check the source data and units I provide. Ask what decision the figures should support if that’s unclear. Separate the inputs from the formulas. Reconcile the totals and show what changes when you exclude the main driver of the change. Treat missing values and zero baselines explicitly. Check that editing an input updates both the conclusion and the chart.",
  },
  {
    id: "website",
    format: "Website",
    brief: "Which listening night should I visit?",
    assignment:
      "Build a single offline page for Ondas at Sala do Cais, Pier 6, Hall B. Doors at 18:30 and sets at 19:00 and 20:30 both nights. Friday 16 April 2027 features dock recordings and a quartet. Saturday 17 April features piano with tide sounds and two voices on a tape loop. The step-free blue courtyard gate is open both nights. The street entrance is closed Saturday. Free entry, 36 seats in arrival order. Returning guests have priority for the second set, with spare seats offered at 20:15.",
    lesson:
      "Choosing a night changes the programme and entrance instructions together. The information guests need at the door works offline.",
    draft:
      "Design a responsive event page. Work from my programme, venue and identity materials. Ask about missing dates, access details or audience needs. Give the event its own visual character. Let visitors compare dates and find the right entrance quickly. Verify every interaction on a small screen and with a keyboard. Leave unconfirmed details open for me to resolve.",
  },
  {
    id: "research",
    format: "Research",
    brief: "Should the workshop change nights?",
    assignment:
      "Write a decision brief for a print room that wants to fill more of its 12 seats. Four weeks of booking-only workshops produced these booked/attended pairs. Saturday block printing had 10/9, 11/10, 10/10 and 11/10. Thursday etching had 12/8, 11/7, 12/9 and 11/8. After the pilot we emailed 96 members to ask which night they preferred for next month. Anonymous replies favoured Thursday 28 to 12. Should we move Saturday’s workshop? Include the records and a way to test your reasoning.",
    lesson:
      "The survey and the sign-in sheets point in different directions. Check what each one measures before picking a time.",
    draft:
      "Write a decision brief for a choice I am weighing. Use my material first and clarify any gaps in the evidence or the outcome that matters. Link each important claim to a primary source, show the denominators and make the strongest case against your recommendation. Explain what remains uncertain and propose the smallest test that could change the decision.",
  },
  {
    id: "document",
    format: "Document",
    brief: "Who’s on the door on Saturday?",
    assignment:
      "Write one editable page for the Ondas door team at Sala do Cais, Saturday 17 April 2027. Street entrance shut for repairs. Inês checks the step-free blue courtyard gate and gets the counter at 18:00. Tomás redirects arrivals with the blue sign from 18:10 until the first set at 19:00. Open at 18:30. Free entry in order of arrival, 36 seats. Recheck at 20:15 for 20:30, returning guests first. Leonor on channel 2 controls opening and needs separate counts. Log delays, return the gear and cover a locked gate or a full room.",
    lesson:
      "A new volunteer can find their next action by time, then turn to the exact words to use when the room fills up.",
    draft:
      "Write a one-page handover for someone covering a shift for the first time. Check my notes for the schedule, owners, escalation contacts and exceptions. Ask me to fill any gaps. Put the first action at the top, then give a timed checklist with named owners. Include what to say when something goes wrong and how to close the shift. Deliver an editable document and check the printed layout.",
  },
  {
    id: "email",
    format: "Email",
    brief: "How do we ask for the final price?",
    assignment:
      "I’m Rita. Filipa has set aside four rolls of linen and three boxes of buttons costing €228 before freight. Ask for the full price with delivery itemised by noon Thursday. Our director must check it. No charge or shipment until I confirm in writing. The hold ends Friday. We know each other well. Draft only.",
    lesson:
      "The supplier knows what to quote, when to reply and what to do if the buyer never confirms.",
    draft:
      "Draft a short email that gets the information I need in one reply. Check the thread I provide for what we agreed, what is still open and when I need a reply. Ask only for missing context. Match my tone using an example I provide. Acknowledge their last action, make the ask easy to answer and avoid creating any new commitment. Leave it as an unsent draft.",
  },
  {
    id: "software",
    format: "Software",
    brief: "Who covers the last cent?",
    assignment:
      "Build a keyboard-friendly euro bill splitter for 1 to 12 seats. Start at €128.05 for three people. Take a decimal point or comma and at most two fractional digits. Split as evenly as possible, giving any leftover cents to the first seats in order. Never leave a calculation visible for a bad input. Supply testable source.",
    lesson:
      "Try €0.02 split three ways. Two people pay a cent each, one pays nothing and every cent is accounted for.",
    draft:
      "Build a small interactive tool for a repetitive calculation. Use my worked example to identify the inputs and the rule that must always hold. Ask if either is missing. Separate the calculation from the interface. Show errors next to the affected input and clear stale results. Test real examples, boundary values, recovery from mistakes and keyboard operation. Explain how to run it.",
  },
  {
    id: "automation",
    format: "Automation",
    brief: "What if a door count arrives twice?",
    assignment:
      "Simulate closing a 36-seat venue’s log. One entry per local date covers two sets. On 16 April 2027 the counts are 29 and 34. On 17 April the first count is 36 and the second arrives later as 31. Replay both nights and try a conflicting second count of 30. Preserve confirmed counts, distinguish zero from missing and ask for help only when needed. Supply reusable logic. Keep the exercise local and offline.",
    lesson:
      "A missing count keeps one record open. A correction completes it, and replaying the same event leaves the log unchanged.",
    draft:
      "Design a dry run for a recurring process. Identify the trigger, required evidence and person handling exceptions from my notes. Ask me for missing details. Show a normal run, a duplicate, a missing input and a successful retry. Demonstrate how to avoid repeated actions and unnecessary alerts. Keep all effects simulated until I review and approve the plan.",
  },
] as const;

export type ExampleId = (typeof examples)[number]["id"];
