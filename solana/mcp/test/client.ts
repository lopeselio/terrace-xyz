// Drive terrace-solana-mcp like Claude would: bun test/client.ts <tool> '<json args>'
// (no tool = list them). Env (TERRACE_KEYPAIR, SOLANA_RPC_URL, TERRACE_APP_URL…) passes through.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [tool, args = "{}"] = process.argv.slice(2);
const client = new Client({ name: "terrace-solana-test", version: "0" });
await client.connect(new StdioClientTransport({ command: "bun", args: [new URL("../src/index.ts", import.meta.url).pathname], env: { ...(process.env as Record<string, string>) }, stderr: "ignore" }));
if (!tool) {
  for (const t of (await client.listTools()).tools) console.log(`${t.name}: ${t.title}`);
} else {
  const r = (await client.callTool({ name: tool, arguments: JSON.parse(args) })) as { isError?: boolean; content: { text: string }[] };
  console.log(r.isError ? "ERROR: " : "", r.content.map((c) => c.text).join("\n"));
}
await client.close();
