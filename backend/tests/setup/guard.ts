/**
 * Test-database guard (docs/backend/README.md section 5).
 * Runs BEFORE any test, migration or reset touches a database, and throws unless
 * TEST_DATABASE_URL is clearly a separate, local, *_test database.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
/** Query parameters node-postgres uses INSTEAD of the URL's host, port or database (pg-connection-string). */
const OVERRIDE_PARAMS = ["host", "hostaddr", "port", "database", "dbname", "service"];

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

export function assertSafeTestDatabase(env: {
  TEST_DATABASE_URL?: string;
  DATABASE_URL?: string;
  NODE_ENV?: string;
}): string {
  if (env.NODE_ENV === "production") throw new Error("Refusing to run tests with NODE_ENV=production");
  if (!env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set (see backend/.env.example)");

  const test = parse(env.TEST_DATABASE_URL, "TEST_DATABASE_URL");
  const name = dbName(test);
  if (!name.endsWith("_test")) throw new Error(`Test database name must end with _test (got "${name || "(none)"}")`);
  if (!LOCAL_HOSTS.has(test.hostname)) throw new Error(`Test database must be on this computer (got host "${test.hostname}")`);

  if (env.DATABASE_URL) {
    const dev = parse(env.DATABASE_URL, "DATABASE_URL");
    const same = server(dev) === server(test) && port(dev) === port(test) && dbName(dev) === name;
    if (same) throw new Error("TEST_DATABASE_URL points at the same database as DATABASE_URL");
  }
  return env.TEST_DATABASE_URL;
}

/** Second check, after connecting: the server must really be serving the *_test database. */
export function assertConnectedToTestDatabase(
  expectedUrl: string,
  currentDatabase: string,
  /** From `SELECT host(inet_server_addr()), inet_server_port()`: what the SERVER says it is. */
  server?: { address: string | null; port: number | string | null },
): void {
  const url = new URL(expectedUrl);
  const expected = dbName(url);
  if (currentDatabase !== expected) {
    throw new Error(`Connected to "${currentDatabase}" but TEST_DATABASE_URL names "${expected}"; refusing to continue`);
  }
  if (!server || server.address === null) return; // null = Unix socket, which is always local
  if (!["127.0.0.1", "::1"].includes(server.address)) {
    throw new Error(`Connected to server ${server.address}, which is not this computer; refusing to continue`);
  }
  if (String(server.port) !== port(url)) {
    throw new Error(`Connected to port ${server.port} but TEST_DATABASE_URL names port ${port(url)}; refusing to continue`);
  }
}
