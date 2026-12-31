import "server-only";
import { prisma } from "./db";

/** Login emails are unique across the whole platform (checked here; MongoDB can't index optional uniques). */
export async function identifierTaken(email?: string | null): Promise<boolean> {
  if (!email) return false;
  return Boolean(await prisma.user.findFirst({ where: { email, deletedAt: { isSet: false } }, select: { id: true } }));
}
