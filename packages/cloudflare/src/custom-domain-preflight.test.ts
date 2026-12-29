import { describe, expect, it, vi } from "vitest";

import {
  assertNoConflictingCustomDomainCname,
  buildCloudflareDnsRecordsUrl,
  getConflictingCustomDomainCnameRecords,
} from "./custom-domain-preflight.js";
import * as deployExports from "./deploy.js";
import * as indexExports from "./index.js";

describe("custom-domain CNAME preflight", () => {
  it("builds Cloudflare DNS records URL with CNAME filter params", () => {
    expect(buildCloudflareDnsRecordsUrl("zone-123", "app.example.com")).toBe(
      "https://api.cloudflare.com/client/v4/zones/zone-123/dns_records?name=app.example.com&type=CNAME&per_page=100",
    );
  });

  it("ignores proxied *.cdn.cloudflare.net CNAME records", () => {
    const conflicts = getConflictingCustomDomainCnameRecords("app.example.com", [
      {
        id: "1",
        type: "CNAME",
        name: "app.example.com",
        content: "abc123.cdn.cloudflare.net",
        proxied: true,
      },
      {
        id: "2",
        type: "CNAME",
        name: "app.example.com",
        content: "ABC123.CDN.CLOUDFLARE.NET",
        proxied: true,
      },
    ]);

    expect(conflicts).toEqual([]);
  });

  it("flags unproxied *.cdn.cloudflare.net CNAME records", () => {
    const unproxied = {
      id: "1",
      type: "CNAME",
      name: "app.example.com",
      content: "abc123.cdn.cloudflare.net",
      proxied: false,
    };
    const nullProxied = {
      id: "2",
      type: "CNAME",
      name: "app.example.com",
      content: "abc123.cdn.cloudflare.net",
      proxied: null,
    };
    const missingProxied = {
      id: "3",
      type: "CNAME",
      name: "app.example.com",
      content: "abc123.cdn.cloudflare.net",
    };

    expect(
      getConflictingCustomDomainCnameRecords("app.example.com", [
        unproxied,
        nullProxied,
        missingProxied,
      ]),
    ).toEqual([unproxied, nullProxied, missingProxied]);
  });

  it("normalizes trailing dot on *.cdn.cloudflare.net targets", () => {
    const proxiedTrailingDot = {
      id: "1",
      type: "CNAME",
      name: "app.example.com",
      content: "abc123.cdn.cloudflare.net.",
      proxied: true,
    };
    const unproxiedTrailingDot = {
      id: "2",
      type: "CNAME",
      name: "app.example.com",
      content: "abc123.cdn.cloudflare.net.",
      proxied: false,
    };

    expect(
      getConflictingCustomDomainCnameRecords("app.example.com", [
        proxiedTrailingDot,
        unproxiedTrailingDot,
      ]),
    ).toEqual([unproxiedTrailingDot]);
  });

  it("matches hostnames case-insensitively and ignores non-CNAME or other hosts", () => {
    const conflict = {
      id: "1",
      type: "CNAME",
      name: "APP.Example.COM",
      content: "other.example.net",
      proxied: true,
    };
    const records = [
      conflict,
      { id: "2", type: "A", name: "app.example.com", content: "192.0.2.1", proxied: false },
      {
        id: "3",
        type: "CNAME",
        name: "other.example.com",
        content: "other.example.net",
        proxied: false,
      },
    ];

    expect(getConflictingCustomDomainCnameRecords("app.example.com", records)).toEqual([conflict]);
  });

  it("passes when no conflicting CNAME records exist and sends expected headers", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          result: [
            {
              id: "1",
              type: "CNAME",
              name: "app.example.com",
              content: "abc123.cdn.cloudflare.net.",
              proxied: true,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(
      assertNoConflictingCustomDomainCname({
        hostname: "app.example.com",
        zoneId: "zone-123",
        apiToken: "token-abc",
        fetchImpl,
      }),
    ).resolves.toBeUndefined();

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.cloudflare.com/client/v4/zones/zone-123/dns_records?name=app.example.com&type=CNAME&per_page=100",
      {
        headers: {
          Authorization: "Bearer token-abc",
          "content-type": "application/json",
        },
      },
    );
  });

  it("throws listing conflicting name -> content pairs", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          result: [
            {
              id: "1",
              type: "CNAME",
              name: "app.example.com",
              content: "legacy.example.net",
              proxied: false,
            },
            {
              id: "2",
              type: "CNAME",
              name: "APP.example.com",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(
      assertNoConflictingCustomDomainCname({
        hostname: "app.example.com",
        zoneId: "zone-123",
        apiToken: "token-abc",
        fetchImpl,
      }),
    ).rejects.toThrow(
      "Custom-domain preflight blocked app.example.com: remove conflicting CNAME record(s) before deploy (app.example.com -> legacy.example.net, APP.example.com -> <unknown target>).",
    );
  });

  it("throws on non-2xx HTTP status", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("boom", { status: 403 }));

    await expect(
      assertNoConflictingCustomDomainCname({
        hostname: "app.example.com",
        zoneId: "zone-123",
        apiToken: "token-abc",
        fetchImpl,
      }),
    ).rejects.toThrow("Cloudflare DNS preflight failed for app.example.com: API returned 403");
  });

  it("throws on API success: false joining error messages", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          errors: [{ message: "Invalid access token" }, {}, { message: "Permission denied" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(
      assertNoConflictingCustomDomainCname({
        hostname: "app.example.com",
        zoneId: "zone-123",
        apiToken: "token-abc",
        fetchImpl,
      }),
    ).rejects.toThrow(
      "Cloudflare DNS preflight failed for app.example.com: Invalid access token; Permission denied",
    );
  });

  it("throws fallback message when API success: false has no error messages", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ success: false, errors: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(
      assertNoConflictingCustomDomainCname({
        hostname: "app.example.com",
        zoneId: "zone-123",
        apiToken: "token-abc",
        fetchImpl,
      }),
    ).rejects.toThrow(
      "Cloudflare DNS preflight failed for app.example.com: unknown Cloudflare DNS API failure",
    );
  });

  it("propagates fetch rejection and abort errors", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(abortError);

    await expect(
      assertNoConflictingCustomDomainCname({
        hostname: "app.example.com",
        zoneId: "zone-123",
        apiToken: "token-abc",
        fetchImpl,
      }),
    ).rejects.toBe(abortError);
  });

  it("re-exports preflight helpers with identical references from deploy.js and index.js", () => {
    expect(deployExports.buildCloudflareDnsRecordsUrl).toBe(buildCloudflareDnsRecordsUrl);
    expect(deployExports.getConflictingCustomDomainCnameRecords).toBe(
      getConflictingCustomDomainCnameRecords,
    );
    expect(deployExports.assertNoConflictingCustomDomainCname).toBe(
      assertNoConflictingCustomDomainCname,
    );

    expect(indexExports.buildCloudflareDnsRecordsUrl).toBe(buildCloudflareDnsRecordsUrl);
    expect(indexExports.getConflictingCustomDomainCnameRecords).toBe(
      getConflictingCustomDomainCnameRecords,
    );
    expect(indexExports.assertNoConflictingCustomDomainCname).toBe(
      assertNoConflictingCustomDomainCname,
    );
  });
});
