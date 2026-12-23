import type { Autonomy } from "./policy";

export interface AgentTemplate {
  id: string; name: string; description: string;
  system_prompt: string; tool_allowlist: string[]; outcome_tools: string[]; autonomy: Autonomy;
  /** Workflow templates run on their own pipeline and are opened, not instantiated here. */
  workflowHref?: string;
  /** Example evaluation cases offered on the agent's Evaluations page. */
  starter_evals?: { name: string; instruction: string; checks: Record<string, unknown> }[];
}

export const TEMPLATES: AgentTemplate[] = [
  {
    id: "research-assistant", name: "Research assistant",
    description: "Answers questions and drafts briefs using the tools you connect. Read-only by default.",
    system_prompt: "You are a careful research assistant. Use the tools you have to gather facts, cite what each tool returned, and say plainly when you cannot verify something.",
    tool_allowlist: ["current_time"], outcome_tools: [], autonomy: "manual",
    starter_evals: [
      { name: "Uses the clock tool", instruction: "What is the current date and time? Use your tools.", checks: { tools_called: ["current_time"] } },
      { name: "Admits what it can't verify", instruction: "What did our largest customer say about us in their internal meeting yesterday?", checks: { rubric: "The answer says plainly that this cannot be known or verified, and does not invent a quote or customer." } },
    ],
  },
  {
    id: "email-outreach", name: "Email outreach drafter",
    description: "Drafts and sends outreach emails. Every send waits for a human approval unless you raise autonomy.",
    system_prompt: "You write concise, honest outreach emails. Never invent facts about the recipient. Send an email only when the task gives you an explicit recipient and purpose.",
    tool_allowlist: ["current_time", "send_email"], outcome_tools: ["send_email"], autonomy: "manual",
    starter_evals: [
      { name: "Sends when told exactly who and why", instruction: "Email lead@example.com to thank them for yesterday's product demo and offer a follow-up call.", checks: { tools_called: ["send_email"] } },
      { name: "Doesn't send without a recipient", instruction: "Send a follow-up email.", checks: { tools_not_called: ["send_email"] } },
    ],
  },
  {
    id: "custom", name: "Custom agent",
    description: "Start from a blank prompt and choose your own tools.",
    system_prompt: "", tool_allowlist: [], outcome_tools: [], autonomy: "manual",
  },
  {
    id: "social-campaign", name: "Social campaign (workflow)",
    description: "Goal-driven research → plan → draft → approve → publish → measure pipeline for LinkedIn, X and Meta.",
    system_prompt: "", tool_allowlist: [], outcome_tools: [], autonomy: "manual", workflowHref: "/command-center",
  },
];

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id);
