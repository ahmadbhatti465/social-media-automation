import { notFound } from "next/navigation";

import { getRealUser } from "../auth";
import { levelAllows, platformLevel, type Operator, type PlatformLevel } from "./admin";

/** Every /admin page and action calls this. Everyone else gets a 404, so the console's existence isn't revealed. */
export async function requireOperator(need: PlatformLevel = "support"): Promise<Operator> {
  const user = await getRealUser();
  const level = user ? await platformLevel(user.id) : null;
  if (!user || !levelAllows(level, need)) notFound();
  return { id: user.id, email: user.email, level: level! };
}
