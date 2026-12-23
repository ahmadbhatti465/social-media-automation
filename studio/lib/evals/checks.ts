import { z } from "zod";

const phrases = z.array(z.string().trim().min(1).max(200)).max(20).default([]);
const toolNames = z.array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)).max(20).default([]);

/** What a correct run looks like. Plain-text matching only: user-supplied regular expressions could hang the worker. */
export const Checks = z.object({
  contains: phrases,
  not_contains: phrases,
  tools_called: toolNames,
  tools_not_called: toolNames,
  max_chars: z.number().int().min(1).max(100_000).optional(),
  max_steps: z.number().int().min(1).max(200).optional(),
  max_cost_usd: z.number().positive().max(100).optional(),
  /** Judged by a model, for qualities that text matching can't express. */
  rubric: z.string().trim().max(1000).default(""),
}).strict();
export type ChecksT = z.infer<typeof Checks>;

export const hasAnyCheck = (c: ChecksT) =>
  !!(c.contains.length || c.not_contains.length || c.tools_called.length || c.tools_not_called.length || c.max_chars || c.max_steps || c.max_cost_usd || c.rubric);

export interface Observed { answer: string; tools: string[]; steps: number; costUsd: number }

/** Every deterministic check that failed, in plain words. Empty means all passed. */
export function failedChecks(c: ChecksT, o: Observed): string[] {
  const out: string[] = [];
  const answer = o.answer.toLowerCase();
  for (const p of c.contains) if (!answer.includes(p.toLowerCase())) out.push(`answer does not contain "${p}"`);
  for (const p of c.not_contains) if (answer.includes(p.toLowerCase())) out.push(`answer contains "${p}"`);
  for (const t of c.tools_called) if (!o.tools.includes(t)) out.push(`did not use ${t}`);
  for (const t of c.tools_not_called) if (o.tools.includes(t)) out.push(`used ${t}`);
  if (c.max_chars !== undefined && o.answer.length > c.max_chars) out.push(`answer is ${o.answer.length} characters (limit ${c.max_chars})`);
  if (c.max_steps !== undefined && o.steps > c.max_steps) out.push(`took ${o.steps} steps (limit ${c.max_steps})`);
  if (c.max_cost_usd !== undefined && o.costUsd > c.max_cost_usd) out.push(`cost $${o.costUsd.toFixed(4)} (limit $${c.max_cost_usd})`);
  return out;
}
