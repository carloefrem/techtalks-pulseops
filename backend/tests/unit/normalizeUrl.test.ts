import { describe, expect, it } from "vitest";
import { normalizeMonitorUrl } from "../../src/modules/monitors/normalizeUrl.js";

// docs/api/README.md §6.3: which URLs count as the same monitor target.
describe("normalizeMonitorUrl", () => {
  it("lowercases the scheme and host, drops the default port and the fragment", () => {
    expect(normalizeMonitorUrl("HTTPS://API.example.com:443/health#top")).toBe("https://api.example.com/health");
    expect(normalizeMonitorUrl("http://Example.COM:80/x")).toBe("http://example.com/x");
  });

  it("treats an empty path as /", () => {
    expect(normalizeMonitorUrl("https://example.com")).toBe("https://example.com/");
  });

  it("keeps a non-default port", () => {
    expect(normalizeMonitorUrl("https://example.com:8443/health")).toBe("https://example.com:8443/health");
  });

  it("keeps path and query case and the trailing slash as typed", () => {
    expect(normalizeMonitorUrl("https://example.com/Health?Key=A")).toBe("https://example.com/Health?Key=A");
    expect(normalizeMonitorUrl("https://example.com/health/")).not.toBe(normalizeMonitorUrl("https://example.com/health"));
  });

  it("keeps http and https as different targets", () => {
    expect(normalizeMonitorUrl("http://example.com/")).not.toBe(normalizeMonitorUrl("https://example.com/"));
  });

  it("ignores surrounding whitespace", () => {
    expect(normalizeMonitorUrl("  https://example.com/health  ")).toBe("https://example.com/health");
  });
});
