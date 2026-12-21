export const PLATFORM_LIMITS: Record<string, number> = {
  x: 280,
  linkedin: 3000,
  instagram: 2200,
  meta: 5000,
  facebook: 5000,
};
export const limitFor = (p: string) => PLATFORM_LIMITS[p.toLowerCase()] ?? 2000;
