#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ApiWings } from "@apiwings/sdk";
import { buildTools, registerTools } from "./tools.js";

const apiKey = process.env.APIWINGS_API_KEY;
if (!apiKey) {
  console.error("APIWINGS_API_KEY is required (aw_live_… or aw_test_…). Optional: APIWINGS_BASE_URL.");
  process.exit(1);
}

const server = new McpServer({ name: "apiwings", version: "0.2.2" });
registerTools(server, buildTools(new ApiWings({ apiKey, baseUrl: process.env.APIWINGS_BASE_URL })));
await server.connect(new StdioServerTransport());
