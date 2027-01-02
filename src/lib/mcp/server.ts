/**
 * A small, stateless MCP server (Streamable HTTP transport, JSON responses).
 * Supports initialize, ping, tools/list and tools/call. Each tools/call runs one SealSend
 * API route as the host the OAuth token belongs to.
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { AuthUser } from "@/lib/auth/types";
import { withMobileContext } from "@/lib/auth/mobile-context";
import { MCP_TOOLS, findTool as findAnyTool, inputSchema, pathParams, wrapsBody, type McpTool } from "./tools";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];
const MAX_TEXT = 200_000;

/** "full" has every feature. "directory" is the address listed in Claude's and ChatGPT's directories. */
export type McpProfile = "full" | "directory";

function toolsFor(profile: McpProfile): McpTool[] {
  return profile === "directory" ? MCP_TOOLS.filter((tool) => !tool.unlisted) : MCP_TOOLS;
}

function findTool(name: string, profile: McpProfile): McpTool | undefined {
  const tool = findAnyTool(name);
  return profile === "directory" && tool?.unlisted ? undefined : tool;
}

const DIRECTORY_INSTRUCTIONS = [
  "SealSend is a digital invitation and RSVP app. These tools act as the signed-in host.",
  "Typical flow: list_events or create_event -> add_guest/add_guests -> publish_event -> send_invitations -> get_rsvp_summary / list_responses.",
  "IDs come from list_* tools; never guess them. Dates are ISO 8601 with a timezone offset.",
  "Before anything that contacts guests (send_invitations, send_reminders, send_announcement) or deletes data, show the host what will happen and get a clear yes.",
];

export const SERVER_INSTRUCTIONS: Record<McpProfile, string> = {
  directory: DIRECTORY_INSTRUCTIONS.join("\n"),
  full: [
    ...DIRECTORY_INSTRUCTIONS,
    "Get the same clear yes before anything that spends money (buy_*, start_*checkout). Checkout and billing tools return a link: give it to the host to open; payment never happens inside the chat.",
  ].join("\n"),
};

type JsonRpcId = string | number | null;
interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}
export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export interface ToolContent {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
}
export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

const toolListCache: Partial<Record<McpProfile, unknown[]>> = {};

export function listTools(profile: McpProfile = "full") {
  toolListCache[profile] ??= toolsFor(profile).map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: inputSchema(tool),
    annotations: {
      title: tool.title,
      readOnlyHint: !!tool.readOnly,
      destructiveHint: !!tool.destructive,
      openWorldHint: !!tool.outside,
    },
  }));
  return toolListCache[profile];
}

function errorResult(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Builds the API request a tool call stands for. */
export function buildToolRequest(tool: McpTool, args: Record<string, unknown>, origin: string): NextRequest | { error: string } {
  const params: Record<string, string> = {};
  for (const name of pathParams(tool.path)) {
    const value = args[name];
    if (typeof value !== "string" || !value.trim()) return { error: `${name} is required.` };
    if (!/^[A-Za-z0-9._~-]{1,512}$/.test(value)) return { error: `${name} is not valid.` };
    params[name] = value;
  }
  const url = new URL(`/api/${tool.path.replace(/\{([A-Za-z]+)\}/g, (_, name: string) => encodeURIComponent(params[name]))}`, origin);
  for (const key of Object.keys(tool.query ?? {})) {
    const value = args[key];
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }

  const headers = new Headers({ "x-sealsend-mcp": "1" });
  if (tool.idempotent) headers.set("Idempotency-Key", randomUUID());
  let body: BodyInit | undefined;
  if (tool.build) {
    const built = tool.build(args);
    if ("error" in built) return { error: built.error };
    body = built.body;
    for (const [key, value] of Object.entries(built.headers ?? {})) headers.set(key, value);
  } else if (tool.body || tool.fixedBody) {
    let payload: unknown;
    if (wrapsBody(tool)) {
      payload = args.body;
    } else {
      const reserved = new Set([...pathParams(tool.path), ...Object.keys(tool.query ?? {})]);
      payload = { ...Object.fromEntries(Object.entries(args).filter(([key]) => !reserved.has(key))), ...tool.fixedBody };
    }
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(payload ?? {});
  }
  const request = new NextRequest(url, { method: tool.method, headers, body });
  (request as NextRequest & { mcpParams?: Record<string, string> }).mcpParams = params;
  return request;
}

async function responseToResult(response: Response): Promise<ToolResult> {
  const type = response.headers.get("content-type") ?? "";
  const isError = response.status >= 400;
  if (type.startsWith("image/")) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { content: [{ type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: type.split(";")[0] }], isError };
  }
  let text = await response.text();
  if (type.includes("application/json")) {
    try {
      const data = JSON.parse(text);
      text = isError && data && typeof data === "object" && "error" in data
        ? `Error ${response.status}: ${typeof data.error === "string" ? data.error : JSON.stringify(data.error)}${data.details ? `\n${JSON.stringify(data.details)}` : ""}`
        : JSON.stringify(data, null, 1);
    } catch {
      // Not JSON after all; return the raw text.
    }
  } else if (isError) {
    text = `Error ${response.status}: ${text || response.statusText}`;
  }
  if (!text) text = isError ? `Error ${response.status}` : "Done.";
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n… (truncated; use limit/offset or format=csv for large lists)`;
  return { content: [{ type: "text", text }], isError };
}

export async function callTool(user: AuthUser, name: string, rawArgs: unknown, origin: string, profile: McpProfile = "full"): Promise<ToolResult> {
  const tool = findTool(name, profile);
  if (!tool) return errorResult(`Unknown tool: ${name}`);
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
  const request = buildToolRequest(tool, args, origin);
  if ("error" in request) return errorResult(request.error);
  const params = (request as NextRequest & { mcpParams?: Record<string, string> }).mcpParams ?? {};
  try {
    const response = await withMobileContext({ user, sessionToken: null }, () => tool.handler(request, { params: Promise.resolve(params) }));
    return await responseToResult(response);
  } catch (error) {
    console.error(`MCP tool ${name} failed`, error);
    return errorResult("That didn't work because of a server error. Please try again.");
  }
}

function rpcError(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Handles one JSON-RPC message. Returns null for notifications (no reply). */
export async function handleRpc(message: unknown, user: AuthUser, origin: string, profile: McpProfile = "full"): Promise<JsonRpcResponse | null> {
  if (!message || typeof message !== "object" || (message as JsonRpcRequest).jsonrpc !== "2.0" || typeof (message as JsonRpcRequest).method !== "string") {
    return rpcError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = message as JsonRpcRequest;
  const isNotification = id === undefined;
  if (isNotification) return null;

  switch (method) {
    case "initialize": {
      const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : LATEST_PROTOCOL_VERSION;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "sealsend", title: "SealSend", version: "1.0.0" },
          instructions: SERVER_INSTRUCTIONS[profile],
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: listTools(profile) } };
    case "tools/call": {
      const name = typeof params?.name === "string" ? params.name : "";
      if (!findTool(name, profile)) return rpcError(id, -32602, `Unknown tool: ${name}`);
      return { jsonrpc: "2.0", id, result: await callTool(user, name, params?.arguments, origin, profile) };
    }
    case "resources/list":
      return { jsonrpc: "2.0", id, result: { resources: [] } };
    case "prompts/list":
      return { jsonrpc: "2.0", id, result: { prompts: [] } };
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}
