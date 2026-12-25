import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { publicForm } from "@/lib/lead-form";
import { isRtl } from "@/lib/locale";
import { Enquiry } from "./enquiry";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const f = await publicForm((await params).slug);
  return { title: { absolute: f?.texts.title ?? "Not found" }, robots: { index: false }, referrer: "no-referrer" };
}

/** A customer's enquiry page. It carries the customer's name and language, not ours. */
export default async function EnquiryPage({ params, searchParams }: Props) {
  const f = await publicForm((await params).slug);
  if (!f) notFound();
  const l = (await searchParams).l;
  return (
    <main className="enquiry" lang={f.form.language} dir={isRtl(f.form.language) ? "rtl" : "ltr"}>
      <p className="enquiry-name">{f.client.name}</p>
      <div className="card card-pad">
        <Enquiry slug={f.form.slug} link={typeof l === "string" ? l.slice(0, 20) : ""} texts={f.texts} channels={f.channels} privacyUrl={f.form.privacy_url} />
      </div>
    </main>
  );
}
