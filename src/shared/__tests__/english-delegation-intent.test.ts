import { describe, expect, it } from "vitest";
import { hasAffirmativeDelegationAction, hasEnglishDelegationAction } from "../delegation-intent";

describe("asking for sub-agents in everyday English", () => {
  it.each([
    "Start two sub-agents: one renders, the other checks the frames.",
    "start 2 subagents",
    "Start a few sub agents to compare the options.",
    "Launch a sub-agent to check the frames.",
    "Launch three child agents, one per file.",
    "Create two sub-agents for this.",
    "Create a sub-agent that reads the logs.",
    "Run sub-agents in parallel.",
    "Kick off a couple of subagents to look at the logs.",
    "Fire up several sub-agents.",
    "Spin up two research sub-agents.",
    "Set up two sub-agents, one per GPU.",
    "Get two sub-agents to check it.",
    "Bring in a sub-agent for the review.",
    "Start two sub-agents checking the frames.",
    // It receives the work.
    "Split this between two sub-agents.",
    "Split the work across sub-agents.",
    "Divide the files among three subagents.",
    "Hand this off to a sub-agent.",
    // The work is done with it, or by it.
    "Do this with two sub-agents.",
    "Check the frames with two sub-agents.",
    "Render both halves in parallel with sub-agents.",
    "Work in parallel with sub-agents.",
    "With two sub-agents, render both halves.",
    "Review the report using sub-agents.",
    "Research the three vendors with sub-agents.",
    "Start two sub-agents (one per GPU).",
    "Two sub-agents should check the frames.",
    "I want two sub-agents to check the frames.",
    "I need a few sub-agents on this.",
    "Let two sub-agents check the frames.",
    "I want sub-agents to compare the three options.",
    "Start two sub-agents and the render at the same time.",
    "Open the report, start two sub-agents and compare their notes.",
    // Polite forms.
    "Can you please start two sub-agents?",
    "Could you launch a sub-agent for the tests?",
    "I'd like you to start two sub-agents.",
    "Let's kick off two sub-agents.",
    "OK, now start two sub-agents.",
    "Go ahead and launch two sub-agents.",
    // Later in the sentence or the message.
    "Read the report, then start two sub-agents.",
    "Read the files that changed, then launch two sub-agents.",
    "Write a summary that lists the costs, then launch a sub-agent to check it.",
    "Read the report and launch a sub-agent to check it.",
    "Go to the render folder and start two sub-agents.",
    "To speed this up, launch three sub-agents.",
    "For this task, use two sub-agents.",
    "Fix the crash in the parser. Then start two sub-agents to test it.",
    "Render the clip\n- start two sub-agents\n- join the frames",
    "Render the clip\nStart two **sub-agents**",
    "Do not delete anything. Start two sub-agents.",
  ])("counts as a request: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(true);
  });

  it.each([
    "Don't start sub-agents.",
    "Do not launch any sub-agents.",
    "Render the clip without sub-agents.",
    "Never create sub-agents for this.",
    "No sub-agents please.",
    "Do it yourself instead of starting two sub-agents.",
    "Two sub-agents should not run here.",
    // The model may decide, so nobody asked.
    "Start sub-agents if needed.",
    "Feel free to launch sub-agents.",
  ])("does not count when refused or left open: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    "How do sub-agents start?",
    "Why did the two sub-agents start twice?",
    "Explain how to launch a sub-agent.",
    "Can you explain how to launch a sub-agent?",
    "Can you tell me how to set up and launch sub-agents?",
    "Did you start two sub-agents?",
    "What happens when I start two sub-agents?",
    "Is it possible to run two sub-agents?",
    "You started two sub-agents yesterday.",
    "What is wrong with sub-agents?",
    "Can you check what is wrong with two sub-agents?",
    "I have a problem with two sub-agents.",
    "Two sub-agents should have started.",
    "Two sub-agents should run at once, but only one does.",
  ])("does not count for questions and talk: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    "Fix the bug where we start two sub-agents.",
    "Fix the bug where we stop and start two sub-agents.",
    "Fix the crash that happens when I open a task, start two sub-agents and quit.",
    "Add a button that launches a sub-agent.",
    "Add a button to launch a sub-agent.",
    "Create a button launching sub-agents.",
    "Create a sub-agent class.",
    "Create the sub-agent panel.",
    "Start a sub-agent settings page.",
    "Run the sub-agent tests.",
    "Create two tests for sub-agents.",
    "Write a doc on starting sub-agents.",
    "Write a script to build and launch a sub-agent.",
    "Add a script to save, launch a sub-agent and report.",
    "The setting lets it save and launch two sub-agents.",
    "The app should save the file and start two sub-agents.",
    "The app should then start two sub-agents.",
    "Write a test with two sub-agents.",
    "Fix the crash with two sub-agents.",
    "Check the panel with two sub-agents.",
    "Split the sub-agent panel in two.",
    "Split the token budget between sub-agents.",
    "Give each sub-agent a name.",
    "Two sub-agents should share one color.",
    "I want two sub-agents to show on one line.",
    "Compare the main agent with two sub-agents.",
    "Two sub-agents can edit the same file, which is a bug. Fix it.",
    "Two sub-agents could overwrite each other. Add a lock.",
    "Two sub-agents should use the same cache.",
    "I want sub-agents to use a cheaper model by default.",
    "I need sub-agents to use less memory.",
    "We need sub-agents to report their cost in the UI.",
    "Let two sub-agents write to one file.",
    "Start two sub-agents and the app freezes.",
    "Start two sub-agents and nothing happens.",
    "Start two sub-agents and it crashes.",
    "The app crashes. Open a task, start two sub-agents and watch the sidebar.",
    "Steps to reproduce:\n1. Open a task\n2. Start two sub-agents\n3. Quit",
  ])("does not count for work on the feature: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    'Translate "start two sub-agents" into French.',
    "The message says: start two sub-agents",
    "Fix the wording.\n> Start two sub-agents",
    "Fix the wording.\n```text\nStart two sub-agents\n```",
  ])("does not count in quotes, code or after a colon: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    "Start two agents.",
    "Create an agent for customer support.",
    "Launch the agent.",
    "Start the SSH agent.",
  ])("leaves agents that are not sub-agents as they were: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it("leaves the check for bot conversations as it was", () => {
    expect(hasEnglishDelegationAction("Start two sub-agents.")).toBe(false);
    expect(hasEnglishDelegationAction("Spawn two sub-agents.")).toBe(true);
  });

  it.each(["start two ", "check the frames and ", "split this, ", "a ", "- Start\n", " "])(
    "stays fast on long text that repeats %j",
    (part) => {
      const started = performance.now();
      expect(hasAffirmativeDelegationAction(`${part.repeat(20_000)} sub-agent-x`)).toBe(false);
      expect(performance.now() - started).toBeLessThan(2_000);
    },
  );
});
