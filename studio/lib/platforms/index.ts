import { linkedin } from "./linkedin";
import { metaAdapter } from "./meta";
import { x } from "./x";
import { PLATFORM_IDS, type PlatformAdapter, type PlatformId } from "./types";

export const ADAPTERS: Record<PlatformId, PlatformAdapter> = {
  linkedin,
  x,
  instagram: metaAdapter("instagram"),
  meta: metaAdapter("meta"),
};

export const adapterFor = (p: string): PlatformAdapter | null => (PLATFORM_IDS as string[]).includes(p) ? ADAPTERS[p as PlatformId] : null;
export * from "./types";
