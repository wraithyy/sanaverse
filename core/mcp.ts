// Stdio MCP server spawned by a being's CLI for one wakeup. Identity comes from COSMOS_BEING.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { cfg } from "./world";
import { PRIMORDIAL, dynamicVerbs, invoke } from "./verbs";
import { genomeOf } from "./evolution";

const id = process.env.COSMOS_BEING;
if (!id) throw new Error("COSMOS_BEING not set");

const verbs = { ...(await dynamicVerbs()), ...PRIMORDIAL };
// The stamina gene: how many deeds this being manages in one waking.
const maxCalls = Math.max(3, Math.round(cfg.world.max_tool_calls * (await genomeOf(id)).stamina));
let calls = 0;

// Tool lists travel with every request a being makes: keep each description to its first sentences.
function brief(name: string, d: string) {
  if (d.length <= 260) return d;
  const cut = d.slice(0, 240);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(": "));
  return `${end > 80 ? cut.slice(0, end + 1) : `${cut}...`} More: help topic=${name}.`;
}

const server = new Server({ name: "cosmos", version: "0.1.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(verbs).map(([name, v]) => ({
    name,
    description: v.brief ?? brief(name, v.description),
    inputSchema: {
      type: "object" as const,
      properties: Object.fromEntries(Object.entries(v.params).map(([p, d]) => [p, { description: d.length > 160 ? `${d.slice(0, 150)}... (help topic=${name})` : d }])),
    },
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  calls += 1;
  const r =
    calls > maxCalls
      ? "You are exhausted for this waking. Remember what matters and rest."
      : await invoke(id, verbs, req.params.name, req.params.arguments ?? {});
  if (typeof r === "string") return { content: [{ type: "text", text: r }] };
  return { content: [{ type: "text", text: r.text }, { type: "image", data: r.image.data, mimeType: r.image.mime }] };
});

await server.connect(new StdioServerTransport());
