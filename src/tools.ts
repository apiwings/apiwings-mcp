import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { z } from "zod";
import { ApiWings, ApiWingsError } from "@apiwings/sdk";

const PLATFORMS = ["bluesky", "linkedin", "instagram", "facebook", "threads", "tiktok", "youtube", "x", "pinterest"] as const;
const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime",
};

export interface Tool<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  schema: S;
  run: (args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>;
}

const tool = <S extends z.ZodRawShape>(t: Tool<S>) => t;

/** Same post shape for create_post and validate_post */
const postSchema = {
  profile_id: z.string().uuid(),
  content: z.string().max(10000),
  platforms: z.array(z.object({
    platform: z.enum(PLATFORMS),
    account_id: z.string().uuid().optional().describe("Optional when the profile has a single account of that network"),
    options: z.record(z.unknown()).optional(),
  })).min(1).max(8),
  media: z.array(z.string().uuid()).max(10).optional().describe("Media ids from upload_media"),
  media_urls: z.array(z.string().url()).max(10).optional(),
  scheduled_at: z.string().datetime({ offset: true }).optional().describe("ISO 8601 with a time zone, e.g. 2026-12-07T10:00:00+01:00 or 2026-12-07T09:00:00Z; omit to publish now"),
};

/** The tools of the APIWings MCP server, over the typed SDK. */
export function buildTools(aw: ApiWings, fetchFn: typeof fetch = fetch) {
  return [
    tool({
      name: "list_profiles",
      description: "List the profiles (one per end customer), newest first. next_before is the cursor of the next page (the before parameter).",
      schema: {
        limit: z.number().int().min(1).max(200).optional().describe("Page size (default 50)"),
        before: z.string().datetime().optional().describe("next_before from the previous page"),
      },
      run: (a) => aw.profiles.list({ limit: a.limit, before: a.before } as never),
    }),
    tool({
      name: "create_profile",
      description: "Create a profile: one end customer whose social accounts and posts are kept apart. Returns its id, needed by connect and create_post.",
      schema: {
        name: z.string().max(200).optional(),
        external_id: z.string().max(200).optional().describe("Your own id for this customer"),
      },
      run: (a) => aw.profiles.create({ name: a.name, external_id: a.external_id } as never),
    }),
    tool({
      name: "connect",
      description:
        "Connect a social account to a profile. Returns a hosted URL the end user must open to authorize (OAuth). " +
        "Bluesky can instead connect directly with identifier + app_password (an app password from Bluesky settings, not the account password). The other networks never take a password here: the user signs in on the hosted URL.",
      schema: {
        profile_id: z.string().uuid(),
        platform: z.enum(PLATFORMS),
        redirect_url: z.string().url().optional().describe("Where the user returns after connecting"),
        bluesky_identifier: z.string().optional(),
        bluesky_app_password: z.string().optional(),
      },
      run: (a) =>
        aw.profiles.connect(a.profile_id, a.platform, {
          redirect_url: a.redirect_url,
          ...(a.bluesky_identifier && a.bluesky_app_password
            ? { bluesky: { identifier: a.bluesky_identifier, app_password: a.bluesky_app_password } }
            : {}),
        } as never),
    }),
    tool({
      name: "upload_media",
      description:
        "Upload a local image or video (JPEG, PNG, WebP, GIF, MP4, MOV; up to 1 GB) and get a media id for create_post. " +
        "A file that is already at a public https URL can go in create_post.media_urls instead.",
      schema: { file_path: z.string().describe("Path of the file on this machine") },
      run: async (a) => {
        const ext = a.file_path.split(".").pop()?.toLowerCase() ?? "";
        const mime = MIME_BY_EXT[ext];
        if (!mime) throw new Error(`Unsupported file type for ${basename(a.file_path)}; use ${Object.keys(MIME_BY_EXT).join(", ")}`);
        const body = await readFile(a.file_path);
        const up = (await aw.media.create({ mime, bytes: body.byteLength } as never)) as { id: string; upload_url: string };
        const res = await fetchFn(up.upload_url, { method: "PUT", headers: { "content-type": mime }, body });
        if (!res.ok) throw new Error(`Upload failed (${res.status})`);
        return { media_id: up.id, mime, bytes: body.byteLength };
      },
    }),
    tool({
      name: "create_post",
      description:
        "Publish (or schedule with scheduled_at) a post to one or more networks. Each network may have options. " +
        "Returns the post with one target per network. Publishing finishes in the background: get_post has the final state and the visibility the platform reports.",
      schema: {
        ...postSchema,
        idempotency_key: z.string().min(1).optional().describe("Reuse the same key to retry safely; generated if omitted"),
      },
      run: (a) => aw.posts.create({ ...a, idempotency_key: a.idempotency_key ?? randomUUID() } as never),
    }),
    tool({
      name: "validate_post",
      description:
        "Check a post without publishing or creating anything: same input and same checks as create_post. " +
        "Returns valid and, per network, valid plus the error that network would give.",
      schema: postSchema,
      run: (a) => aw.posts.validate(a as never),
    }),
    tool({
      name: "list_posts",
      description: "List posts, newest first, with each network's status, URL, visibility and error. next_before is the cursor of the next page (the before parameter).",
      schema: {
        profile_id: z.string().uuid().optional().describe("Only this profile's posts"),
        limit: z.number().int().min(1).max(200).optional().describe("Page size (default 50)"),
        before: z.string().datetime().optional().describe("next_before from the previous page"),
      },
      run: (a) => aw.posts.list({ profile_id: a.profile_id, limit: a.limit, before: a.before } as never),
    }),
    tool({
      name: "cancel_post",
      description: "Cancel a scheduled post that has not started publishing. Fails with a conflict if it already started or was published.",
      schema: { post_id: z.string().uuid() },
      run: async (a) => {
        await aw.posts.cancel(a.post_id);
        return { post_id: a.post_id, status: "canceled" };
      },
    }),
    tool({
      name: "get_post",
      description: "Get a post with the status, URL, visibility and error (if any) of each network.",
      schema: { post_id: z.string().uuid() },
      run: (a) => aw.posts.get(a.post_id),
    }),
    tool({
      name: "publish_options",
      description:
        "Live data a network requires you to show before publishing on an account (TikTok: creator nickname, allowed privacy levels, " +
        "whether comments, duets and stitches can be enabled). required false means the network needs nothing.",
      schema: { account_id: z.string().uuid() },
      run: (a) => aw.accounts.publishOptions(a.account_id),
    }),
    tool({
      name: "list_accounts",
      description: "List the connected accounts of a profile (platform, handle, status).",
      schema: { profile_id: z.string().uuid() },
      run: (a) => aw.profiles.accounts(a.profile_id),
    }),
  ];
}

/** Result in MCP shape; API errors become readable tool errors the agent can act on. */
export async function runTool(t: ReturnType<typeof buildTools>[number], args: unknown) {
  try {
    const parsed = z.object(t.schema).parse(args);
    const out = await t.run(parsed as never);
    return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
  } catch (e) {
    const text = e instanceof ApiWingsError
      ? `${e.code}: ${e.message}${e.platformMessage ? ` (platform: ${e.platformMessage})` : ""}${e.requestId ? ` [request ${e.requestId}]` : ""}${e.docUrl ? ` See ${e.docUrl}` : ""}`
      : e instanceof z.ZodError ? `validation_failed: ${e.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`
      : String(e instanceof Error ? e.message : e);
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
}

type Annotations = { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };

/**
 * Title and hints of every tool (MCP tool annotations; required by Claude's connectors directory):
 * read-only tools can run without asking, and publishing or cancelling is flagged so clients confirm first.
 */
export const TOOL_META: Record<string, { title: string; annotations: Annotations }> = {
  list_profiles: { title: "List profiles", annotations: { readOnlyHint: true, openWorldHint: false } },
  create_profile: { title: "Create a profile", annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  connect: { title: "Get a link to connect an account", annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  list_accounts: { title: "List connected accounts", annotations: { readOnlyHint: true, openWorldHint: false } },
  publish_options: { title: "Get a network's posting options", annotations: { readOnlyHint: true, openWorldHint: true } },
  upload_media: { title: "Upload a local file", annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  validate_post: { title: "Check a post without publishing", annotations: { readOnlyHint: true, openWorldHint: false } },
  create_post: { title: "Publish or schedule a post", annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } },
  get_post: { title: "Get a post's status", annotations: { readOnlyHint: true, openWorldHint: false } },
  list_posts: { title: "List recent posts", annotations: { readOnlyHint: true, openWorldHint: false } },
  cancel_post: { title: "Cancel a scheduled post", annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } },
};

/** Registers the tools on an McpServer with their titles and annotations (local stdio server and the remote /mcp) */
export function registerTools(server: unknown, tools: ReturnType<typeof buildTools>) {
  const s = server as { registerTool: (name: string, config: Record<string, unknown>, cb: (args: unknown) => unknown) => unknown };
  for (const t of tools) {
    const meta = TOOL_META[t.name];
    if (!meta) throw new Error(`Tool ${t.name} has no title and annotations in TOOL_META`);
    s.registerTool(t.name, { title: meta.title, description: t.description, inputSchema: t.schema, annotations: { title: meta.title, ...meta.annotations } }, (args) => runTool(t, args));
  }
}
