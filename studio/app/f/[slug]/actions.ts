"use server";

import type { Channel } from "@/lib/comms/gate";
import { publicForm, submitEnquiry } from "@/lib/lead-form";
import { formUrl } from "@/lib/links";
import { rateLimit } from "@/lib/rate-limit";
import { visitor } from "@/lib/visitor";

export interface FormState { sent: boolean; error: string; values: Record<string, string>; agreed: string[] }

export async function sendEnquiry(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  const values = Object.fromEntries(["name", "email", "phone", "message"].map((k) => [k, s(k).slice(0, 2000)]));
  const agreed = fd.getAll("agree").map(String);
  const f = await publicForm(s("slug"));
  if (!f) return { sent: false, error: "This page is closed.", values, agreed };
  // People cannot see this field; programs fill it in. They are told it worked and nothing is saved.
  if (s("company_website")) return { sent: true, error: "", values: {}, agreed: [] };
  const { ip } = await visitor();
  const [mine, all] = await Promise.all([rateLimit(`form:${f.form.slug}:${ip}`, 5, 60 * 60_000), rateLimit(`form:${f.form.slug}`, 200, 60 * 60_000)]);
  if (!mine.ok || !all.ok) return { sent: false, error: f.texts.try_again, values, agreed };
  const error = await submitEnquiry(f, { name: values.name, email: values.email, phone: values.phone, message: values.message, agreed: agreed as Channel[], link: s("l"), page: formUrl(f.form.slug) });
  return error ? { sent: false, error, values, agreed } : { sent: true, error: "", values: {}, agreed: [] };
}
