import { requireOperator } from "@/lib/platform/guard";
import { INDUSTRIES } from "@/lib/industries";
import { COUNTRIES, LANGUAGES } from "@/lib/locale";
import { AddClientForm } from "./form";

export const dynamic = "force-dynamic";

export default async function NewClientPage() {
  await requireOperator("admin");
  return (
    <>
      <div className="page-head animate-in delay-75"><div><h1>Add client</h1><p>Makes a separate workspace. Only you and the people you invite can see it.</p></div></div>
      <AddClientForm industries={INDUSTRIES.map((i) => ({ value: i.id, label: i.label }))} countries={COUNTRIES.map((c) => ({ value: c.code, label: c.name, language: c.language }))} languages={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))} />
    </>
  );
}
