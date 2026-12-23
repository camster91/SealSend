import { handleMcpPost, mcpDelete, mcpGet, mcpOptions } from "@/lib/mcp/endpoint";

/** Every SealSend feature, for hosts who paste this address into their AI app. */
export const runtime = "nodejs";

export const POST = (request: Request) => handleMcpPost(request, "full");
export { mcpGet as GET, mcpDelete as DELETE, mcpOptions as OPTIONS };
