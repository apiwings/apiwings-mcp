# @apiwings/mcp

MCP server for [APIWings](https://apiwings.com): lets Claude, Cursor or any MCP client connect social accounts and publish to Instagram, Facebook, Threads, LinkedIn, TikTok, YouTube, Bluesky, X and Pinterest.

## Tools

| Tool | What it does |
|---|---|
| `list_profiles` / `create_profile` | Profiles (one per end customer) |
| `connect` | Link for the user to connect a network |
| `list_accounts` | Connected accounts of a profile |
| `publish_options` | What a network requires you to show before posting (for example TikTok's creator info) |
| `upload_media` | Upload a local file and get its media id |
| `validate_post` | Check a post without publishing anything (result per network) |
| `create_post` | Publish now or schedule |
| `get_post` / `list_posts` | Status, URL, visibility and error per network |
| `cancel_post` | Cancel a scheduled post that has not started |

## Remote server (nothing to install)

APIWings also runs this server for you at `https://mcp.apiwings.com/mcp`. Add that URL to Claude (Settings → Connectors → Add custom connector), Claude Code (`claude mcp add --transport http apiwings https://mcp.apiwings.com/mcp`) or Cursor, and sign in to APIWings. See the [MCP guide](https://apiwings.com/docs/mcp).

## Local setup (this package)

Create an API key in the APIWings dashboard under **API keys**. Start with a test key (`aw_test_`): the agent can try everything and nothing is posted. The key goes in the server's environment, never in the conversation.

**Claude Desktop:** the easiest way is the one-click extension from [apiwings.com/docs/mcp](https://apiwings.com/docs/mcp), which asks for the key in a form. Or add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "apiwings": {
      "command": "npx",
      "args": ["-y", "@apiwings/mcp"],
      "env": {
        "APIWINGS_API_KEY": "aw_test_..."
      }
    }
  }
}
```

**Claude Code:**

```bash
claude mcp add apiwings -e APIWINGS_API_KEY=aw_test_... -- npx -y @apiwings/mcp
```

**Cursor and other clients:** the same `command`, `args` and `env` as above in their MCP settings.

`create_post` creates the idempotency key if the agent does not pass one. Errors come back as readable text with the code, the network's message and a link to the docs.

Documentation: [MCP guide](https://apiwings.com/docs/mcp) · [quickstart](https://apiwings.com/docs/quickstart) · support@apiwings.com

MIT License · LV Tech Labs, S.L.U.
