/**
 * Test-database guard (docs/backend/README.md section 5).
 * Runs BEFORE any test, migration or reset touches a database, and throws unless
 * TEST_DATABASE_URL is clearly a separate, local, *_test database.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
/**
 * Query parameters that make node-postgres (?host=, ?port=) or libpq tools such as psql
 * (also ?hostaddr=, ?dbname=, ?service=) connect somewhere other than the URL says.
 */
const OVERRIDE_PARAMS = ["host", "hostaddr", "port", "database", "dbname", "service"];
/**
 * Environment variables that node-postgres or libpq (psql) use when the URL leaves something out.
 * A URL with no port silently takes PGPORT, so the guard would check 5432 while the driver
 * connects elsewhere (PULSE-128). PGHOSTADDR and PGSERVICE redirect psql even when the URL is complete.
 */
const OVERRIDE_ENV = ["PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGSERVICE"] as const;

function parse(url: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new Error(`${label} must start with postgresql://`);
  // The guard must judge the same target the driver will connect to, so nothing may override it.
  const override = OVERRIDE_PARAMS.find((p) => parsed.searchParams.has(p));
  if (override) throw new Error(`${label} must not use ?${override}= (it changes where the driver really connects)`);
  return parsed;
}

const dbName = (u: URL) => decodeURIComponent(u.pathname.replace(/^\//, ""));
const port = (u: URL) => u.port || "5432";
/** localhost, 127.0.0.1 and ::1 are three spellings of the same server. */
const server = (u: URL) => (LOCAL_HOSTS.has(u.hostname) ? "loopback" : u.hostname);

export function assertSafeTestDatabase(
  env: {
    TEST_DATABASE_URL?: string;
    DATABASE_URL?: string;
    NODE_ENV?: string;
  } & Partial<Record<(typeof OVERRIDE_ENV)[number], string>>,
): string {
  if (env.NODE_ENV === "production") throw new Error("Refusing to run tests with NODE_ENV=production");
  if (!env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set (see backend/.env.example)");
  const envOverride = OVERRIDE_ENV.find((name) => env[name]);
  if (envOverride) {
    throw new Error(`${envOverride} is set; unset it before running tests (it can change where the driver or psql really connects)`);
  }

  const test = parse(env.TEST_DATABASE_URL, "TEST_DATABASE_URL");
  const name = dbName(test);
  if (!name.endsWith("_test")) throw new Error(`Test database name must end with _test (got "${name || "(none)"}")`);
  if (!LOCAL_HOSTS.has(test.hostname)) throw new Error(`Test database must be on this computer (got host "${test.hostname}")`);
  // Without a port, node-postgres and psql fall back to PGPORT or their own default, not what the guard compares.
  if (!test.port) throw new Error("TEST_DATABASE_URL must include a port, e.g. localhost:5432");

  if (env.DATABASE_URL) {
    const dev = parse(env.DATABASE_URL, "DATABASE_URL");
    const same = server(dev) === server(test) && port(dev) === port(test) && dbName(dev) === name;
    if (same) throw new Error("TEST_DATABASE_URL points at the same database as DATABASE_URL");
  }
  return env.TEST_DATABASE_URL;
}

/** Second check, after connecting: the server must really be serving the *_test database. */
export function assertConnectedToTestDatabase(expectedUrl: string, currentDatabase: string): void {
  const expected = dbName(new URL(expectedUrl));
  if (currentDatabase !== expected) {
    throw new Error(`Connected to "${currentDatabase}" but TEST_DATABASE_URL names "${expected}"; refusing to continue`);
  }
}
