import { describe, expect, it } from "vitest";
import { TaskStrategyService } from "../../agent/strategy/TaskStrategyService";
import {
  buildBotTeamContextPrompt,
  hasBotTeamDelegationRequest,
  type BotTeamPromptContext,
} from "../bot-team";

const context: BotTeamPromptContext = {
  teamName: "My chosen team",
  isLead: false,
  peers: [{ id: "user-bot-id", name: "quality+crew", displayName: "Quality Crew" }],
};

describe("configured bot team guidance", () => {
  it.each([
    "Run STARTUP. Identify available sources and missing access. Do not create\nschedules, delegate work, or launch project tasks yet.",
    "Read my notes. Don't delegate work or use send_agent_message.",
    "Read context without delegating to a teammate.",
    "Never ask Quality Crew for this work.",
    "No delegation; inspect the available files yourself.",
    "No scheduling, delegation, or project launches. Read my notes.",
    "Explain how delegation works.",
    "Read my teammate’s notes.",
    "Do not create schedules or then delegate work.",
    "Explain how to ask Quality Crew for a review.",
    "What does send_agent_message do?",
    "Do not translate this: spawn agents",
    "How can you spawn agents?",
    "How can you ask Quality Crew?",
    "Why would you use agents?",
    "Do you have agents?",
    "Explain:\nspawn agents",
    "Translate into Portuguese:\nAsk Quality Crew",
    "Não use agentes",
    "Não delegue. Não use agents.",
    "Sem permissão, não faça isto:\nspawn agents",
    "No hagas lo siguiente:\nspawn agents",
    "Bunu yapma:\nspawn agents",
    "Ne fais pas ceci : spawn agents",
    "Discuss `spawn 3 agents`.",
    "Please review this quote: “Please use subagents for each region.”",
    "Review the label 'Then ask Quality Crew'.",
    "Summarize this:\n> Please delegate the task.",
    "Review this example:\n```text\nspawn 3 agents\n```",
    "Spawn a child process to run my tests.",
    "Orchestrate the build pipeline.",
    "Use the API to list available agents.",
    "Read the documentation and explain how you can spawn agents.",
  ])("does not route a prohibition to delegation: %s", (text) => {
    expect(hasBotTeamDelegationRequest(text, context)).toBe(false);
    expect(TaskStrategyService.hasExplicitDelegationRequest(text)).toBe(false);
  });

  it.each([
    "Do not change files, but delegate research to another agent.",
    "Do not run commands; delegate research to another agent.",
    "Do not launch project work. Delegate research to another agent.",
    "Please delegate\nresearch to another agent.",
  ])("retains a separate affirmative delegation request: %s", (text) => {
    expect(hasBotTeamDelegationRequest(text, context)).toBe(true);
    expect(TaskStrategyService.hasExplicitDelegationRequest(text)).toBe(true);
  });
  // Live 2026-11-09: "Ask a helper agent to ..." and "Use a subagent ..." never offered
  // spawn_agent, so the model could not hand the work off.
  it.each([
    "Ask a helper agent to list three competitors",
    "Use a subagent to research the market",
    "Can you get a sub-agent to check the logs?",
    "Please use subagents for each region.",
    "Spawn 3 agents to check the sources.",
    "Use subagents in parallel where possible, test everything thoroughly.",
    "Orchestrate independent agents for the reviews.",
    "Read the brief, then ask a helper agent to summarize it.",
  ])("offers delegation for plain helper-agent wording: %s", (text) => {
    expect(TaskStrategyService.hasExplicitDelegationRequest(text)).toBe(true);
  });

  it.each([
    "What does a subagent do?",
    "Explain how to ask an agent for help.",
    "Do not use subagents; read the files yourself.",
    "Ask an unrelated bot to help",
  ])("does not read helper-agent mentions as a request: %s", (text) => {
    expect(TaskStrategyService.hasExplicitDelegationRequest(text)).toBe(false);
  });

  // A match limits a bot to send_agent_message, so asking for an "alt ajan" is not one: the bot
  // keeps its tools, and can still message its team.
  it.each([
    "Bu işi iki alt ajana böl.",
    "İki alt ajan başlat, her biri bir GPU'yu kullansın.",
    "Bunu iki sub-agent ile yap.",
    "İşi ajanlara dağıt.",
  ])("starts no team handoff for a Turkish sub-agent request: %s", (text) => {
    expect(TaskStrategyService.hasExplicitDelegationRequest(text)).toBe(true);
    expect(hasBotTeamDelegationRequest(text, context)).toBe(false);
  });

  it("uses configured stable selectors and replies to the actual requester without inventing a lead", () => {
    const prompt = buildBotTeamContextPrompt(context);
    expect(prompt).toContain('bot="user-bot-id"');
    expect(prompt).toContain('handle="quality+crew"');
    expect(prompt).toContain("actual requesting teammate");
    expect(prompt).toContain("[CORRELATED TEAM REPLY]");
    expect(prompt).not.toContain("As the configured team lead");
    expect(buildBotTeamContextPrompt({ ...context, isLead: true })).toContain(
      "As the configured team lead",
    );
  });

  it("keeps an empty configured team empty", () => {
    expect(buildBotTeamContextPrompt({ ...context, peers: [] })).toContain("No other active bot");
  });

  it.each([
    "Ask Quality Crew for a review",
    "Ask @quality+crew to inspect this",
    "Ask user-bot-id for the result",
    "Ask the Quality Crew for evidence",
  ])("recognizes an actual configured selector: %s", (text) => {
    expect(hasBotTeamDelegationRequest(text, context)).toBe(true);
  });

  it.each([
    "Ask qualityxcrew to inspect this",
    "Ask quality+crew-extra for a review",
    "Ask an unrelated bot to help",
    "Describe the team design",
  ])("does not invent peers or interpret a selector as a regular expression: %s", (text) => {
    expect(hasBotTeamDelegationRequest(text, context)).toBe(false);
  });

  it("keeps explicit delegation language independent of bot names", () => {
    expect(hasBotTeamDelegationRequest("Delegate this focused task")).toBe(true);
    expect(hasBotTeamDelegationRequest("Use send_agent_message")).toBe(true);
    expect(hasBotTeamDelegationRequest("Ask Quality Crew", undefined)).toBe(false);
  });
});
