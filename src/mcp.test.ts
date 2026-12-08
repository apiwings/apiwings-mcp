import { describe, expect, it } from "vitest";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiWings } from "@apiwings/sdk";
import { buildTools, runTool } from "./tools.js";

const PROFILE = "11111111-1111-4111-8111-111111111111";
function setup(routes: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return routes(url, init); }) as unknown as typeof fetch;
  const tools = Object.fromEntries(buildTools(new ApiWings({ apiKey: "aw_test_k", baseUrl: "https://api.test", fetch: fetchFn }), fetchFn).map((t) => [t.name, t]));
  return { calls, tools };
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("MCP tools", () => {
  it("exposes exactly these tools", () => {
    const { tools } = setup(() => json({}));
    expect(Object.keys(tools).sort()).toEqual([
      "cancel_post", "connect", "create_post", "create_profile", "get_post", "list_accounts", "list_posts", "list_profiles",
      "publish_options", "upload_media", "validate_post",
    ]);
  });

  it("maps each new tool to its endpoint", async () => {
    const { tools, calls } = setup((url, init) => (init.method === "DELETE" ? new Response(null, { status: 204 }) : json({ ok: true })));
    const POST = "22222222-2222-4222-8222-222222222222";
    const ACC = "33333333-3333-4333-8333-333333333333";
    await runTool(tools.list_profiles!, { limit: 5 });
    await runTool(tools.create_profile!, { name: "Acme", external_id: "c-42" });
    await runTool(tools.list_posts!, { profile_id: PROFILE, limit: 2 });
    const canceled = await runTool(tools.cancel_post!, { post_id: POST });
    await runTool(tools.validate_post!, { profile_id: PROFILE, content: "hi", platforms: [{ platform: "x" }] });
    await runTool(tools.publish_options!, { account_id: ACC });
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "GET https://api.test/v1/profiles?limit=5",
      "POST https://api.test/v1/profiles",
      `GET https://api.test/v1/posts?profile_id=${PROFILE}&limit=2`,
      `DELETE https://api.test/v1/posts/${POST}`,
      "POST https://api.test/v1/posts/validate",
      `GET https://api.test/v1/accounts/${ACC}/publish-options`,
    ]);
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ name: "Acme", external_id: "c-42" });
    expect(JSON.parse(canceled.content[0]!.text)).toEqual({ post_id: POST, status: "canceled" });
    // validate never needs (nor sends) an idempotency key
    expect(JSON.parse(calls[4]!.init.body as string)).not.toHaveProperty("idempotency_key");
  });

  it("create_post sends an idempotency key when the agent omits it", async () => {
    const { tools, calls } = setup(() => json({ id: "p1" }, 202));
    const r = await runTool(tools.create_post!, { profile_id: PROFILE, content: "hi", platforms: [{ platform: "bluesky" }] });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(calls[0]!.init.body as string).idempotency_key).toMatch(/[0-9a-f-]{36}/);
  });

  it("upload_media creates the media, PUTs the bytes and returns the id", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-"));
    const file = join(dir, "a.png");
    writeFileSync(file, Buffer.from([1, 2, 3]));
    const { tools, calls } = setup((url) => url.startsWith("https://s3.test") ? new Response(null, { status: 200 }) : json({ id: "m1", upload_url: "https://s3.test/put" }, 201));
    const r = await runTool(tools.upload_media!, { file_path: file });
    expect(JSON.parse(r.content[0]!.text)).toEqual({ media_id: "m1", mime: "image/png", bytes: 3 });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ mime: "image/png", bytes: 3 });
    expect(calls[1]).toMatchObject({ url: "https://s3.test/put", init: { method: "PUT" } });
    expect(calls[1]!.init.headers).not.toHaveProperty("authorization");
  });

  it("rejects unknown file types before calling the API", async () => {
    const { tools, calls } = setup(() => json({}));
    const r = await runTool(tools.upload_media!, { file_path: "/x/a.txt" });
    expect(r.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("turns API errors into readable tool errors and validates input", async () => {
    const { tools } = setup(() => json({ code: "auth_expired", error: "Reconnect the account", platform_message: "token revoked", doc_url: "https://apiwings.com/docs/x" }, 401));
    const r = await runTool(tools.get_post!, { post_id: PROFILE });
    expect(r).toMatchObject({ isError: true });
    expect(r.content[0]!.text).toContain("auth_expired: Reconnect the account (platform: token revoked)");
    expect(r.content[0]!.text).toContain("See https://apiwings.com/docs/x");
    const bad = await runTool(tools.get_post!, { post_id: "nope" });
    expect(bad.content[0]!.text).toMatch(/^validation_failed/);
  });
});
