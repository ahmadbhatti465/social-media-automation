"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "../auth";
import { resolveClient } from "../queries";
import { can, type Action } from "../rbac";
import { getAgent, restoreVersion } from "../runtime/agents";
import { addCase, addStarterCases, cancelEval, deleteCase, startEval } from "./service";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const lines = (fd: FormData, k: string) => str(fd, k).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const num = (fd: FormData, k: string) => (str(fd, k) === "" ? undefined : Number(str(fd, k)));

async function act(fd: FormData, action: Action, page: "evals" | "versions", done: string, fn: (c: { clientId: string; userId: string; agentId: string }) => Promise<unknown>): Promise<never> {
  const agentId = str(fd, "agent_id");
  const back = `/agents/${encodeURIComponent(agentId)}/${page}`;
  const user = await requireUser();
  let q = `done=${encodeURIComponent(done)}`;
  if (!can(user.role, action)) q = `error=${encodeURIComponent(`Your role (${user.role}) cannot do that.`)}`;
  else {
    const client = await resolveClient(user);
    try { await fn({ clientId: client.id, userId: user.id, agentId }); }
    catch (e) { q = `error=${encodeURIComponent((e as Error).message.slice(0, 220))}`; }
  }
  revalidatePath(back);
  redirect(`${back}?${q}`);
}

export async function addCaseAction(fd: FormData): Promise<void> {
  await act(fd, "manage_agents", "evals", "Case added.", (c) => addCase(c.clientId, c.userId, c.agentId, {
    name: str(fd, "name"), instruction: str(fd, "instruction"),
    checks: {
      contains: lines(fd, "contains"), not_contains: lines(fd, "not_contains"),
      tools_called: fd.getAll("tools_called").map(String), tools_not_called: fd.getAll("tools_not_called").map(String),
      max_chars: num(fd, "max_chars"), max_steps: num(fd, "max_steps"), rubric: str(fd, "rubric"),
    },
  }));
}
export async function deleteCaseAction(fd: FormData): Promise<void> {
  await act(fd, "manage_agents", "evals", "Case deleted.", (c) => deleteCase(c.clientId, c.userId, str(fd, "id")));
}
export async function starterCasesAction(fd: FormData): Promise<void> {
  await act(fd, "manage_agents", "evals", "Example cases added.", async (c) => {
    const agent = await getAgent(c.clientId, c.agentId);
    if (!agent) throw new Error("Agent not found.");
    if (!(await addStarterCases(c.clientId, c.userId, c.agentId, agent.template))) throw new Error("This template has no more example cases.");
  });
}
export async function startEvalAction(fd: FormData): Promise<void> {
  await act(fd, "run_agents", "evals", "Evaluation started.", (c) => startEval(c.clientId, c.userId, c.agentId));
}
export async function cancelEvalAction(fd: FormData): Promise<void> {
  await act(fd, "run_agents", "evals", "Evaluation canceled.", (c) => cancelEval(c.clientId, c.userId, str(fd, "eval_id")));
}
export async function restoreVersionAction(fd: FormData): Promise<void> {
  await act(fd, "manage_agents", "versions", "Restored as a new version.", (c) => restoreVersion(c.clientId, c.userId, c.agentId, Number(str(fd, "version"))));
}
