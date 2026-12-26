"use server";

import { revalidatePath } from "next/cache";

import { approveByLink, askForChange, type Decision } from "@/lib/approval-links";
import { rateLimit } from "@/lib/rate-limit";
import { visitor } from "@/lib/visitor";

export async function decide(_prev: Decision, fd: FormData): Promise<Decision> {
  const token = String(fd.get("token") ?? "");
  const { ip } = await visitor();
  if (!(await rateLimit(`review:${ip}`, 120, 10 * 60_000)).ok) return { done: 0, error: "Too many tries. Please wait a few minutes." };
  let r: Decision;
  if (fd.get("op") === "change") r = await askForChange(token, String(fd.get("post") ?? ""), String(fd.get("note") ?? ""));
  else r = await approveByLink(token, fd.getAll("seen").map((s) => { const [id, version] = String(s).split(":"); return { id, version: version ?? "" }; }));
  revalidatePath(`/review/${token}`);
  return r;
}
