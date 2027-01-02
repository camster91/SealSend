import { handleMcpPost, mcpDelete, mcpGet, mcpOptions } from "@/lib/mcp/endpoint";

/** The address listed in Claude's and ChatGPT's app directories: every tool their rules allow. */
export const runtime = "nodejs";

export const POST = (request: Request) => handleMcpPost(request, "directory");
export { mcpGet as GET, mcpDelete as DELETE, mcpOptions as OPTIONS };
