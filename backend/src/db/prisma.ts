import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

/**
 * Pins every connection's session to UTC (PULSE-127).
 *
 * `@prisma/adapter-pg` 7.10.1 assumes the session is UTC in both directions:
 * - reading: it replaces the offset PostgreSQL sends with a `timestamptz` by `+00:00`, so in an
 *   Asia/Beirut session a `DEFAULT now()` value comes back 2 hours late;
 * - writing: it sends a JS `Date` as UTC wall-clock time with no offset, which PostgreSQL reads in
 *   the session time zone, so the stored instant is shifted the other way.
 *
 * The setting goes in the URL's `options` parameter because node-postgres lets a parameter in the
 * connection string override the same key in the config object. It is appended last, so it also wins
 * over a `-c TimeZone=...` already in the URL, and startup options beat the server's, the database's
 * and the role's own `TimeZone` setting.
 */
export function withUtcSession(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  const existing = url.searchParams.get("options")?.trim();
  url.searchParams.set("options", existing ? `${existing} -c TimeZone=UTC` : "-c TimeZone=UTC");
  return url.toString();
}

/**
 * Creates a Prisma Client that connects with the node-postgres driver adapter (Prisma 7).
 * Create ONE per process and reuse it. Call $disconnect() on shutdown.
 * Prisma returns BIGINT ids as JavaScript bigint; convert them to strings at the API boundary.
 * Every connection runs in UTC whatever the server's TimeZone is (see withUtcSession).
 */
export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: withUtcSession(databaseUrl) }) });
}
