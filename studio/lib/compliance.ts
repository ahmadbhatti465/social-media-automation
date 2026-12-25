import { reviewCompliance } from "./ai";
import { packFor } from "./industries";
import type { Subject } from "./industries/types";
import type { Client, ComplianceFlag, ComplianceResult } from "./types";

// The rules themselves live in lib/industries: which ones apply depends on the
// workspace's industry and country. This file only runs them.

function dedupe(flags: ComplianceFlag[]): ComplianceFlag[] {
  const seen = new Set<string>();
  const out: ComplianceFlag[] = [];
  for (const f of flags) {
    const key = f.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

export function checkRules(text: string, who: Subject): ComplianceFlag[] {
  return dedupe(packFor(who.industry).rules(who)
    .filter((r) => { r.pattern.lastIndex = 0; return r.pattern.test(text); })
    .map(({ term, reason, suggestion }) => ({ term, reason, suggestion })));
}

export function checkDisclosures(text: string, who: Subject): ComplianceFlag[] {
  const lower = text.toLowerCase();
  return packFor(who.industry).disclosures(who).filter((d) => !d.present(lower))
    .map((d) => ({ term: d.term, reason: d.reason, suggestion: `Add '${d.text}'.` }));
}

export function ensureDisclosures(text: string, who: Subject): string {
  const lower = text.toLowerCase();
  const missing = packFor(who.industry).disclosures(who).filter((d) => !d.present(lower)).map((d) => d.text);
  return missing.length ? `${text.trimEnd()}\n\n${missing.join(" · ")}` : text;
}

export async function checkCompliance(
  text: string,
  client: Client,
  opts: { useLlm?: boolean; requireDisclosures?: boolean } = {},
): Promise<ComplianceResult> {
  const { useLlm = true, requireDisclosures = true } = opts;

  let flags = checkRules(text, client);
  if (requireDisclosures) flags = [...flags, ...checkDisclosures(text, client)];

  let source: ComplianceResult["source"] = "rules";
  if (useLlm && flags.length === 0) {
    const llm = await reviewCompliance(text, client);
    if (!llm.passed) flags = [...flags, ...llm.flags];
    source = "rules+llm";
  }

  flags = dedupe(flags);
  return {
    passed: flags.length === 0,
    flags,
    checked_at: new Date().toISOString(),
    source,
  };
}
