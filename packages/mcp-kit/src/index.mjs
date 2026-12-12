/**
 * @agentmine/mcp-kit — Zero-Dependency Layer-1 ($0) Model Context Protocol (MCP) Toolkit
 *
 * Extracted from agy-context-autopilot (src/mcp-server.mjs), shortforge-studio (studio-mcp.mjs),
 * and agentmine-browser-bridge (site/src/relay-do.js Streamable HTTP /mcp).
 *
 * Works with ZERO external npm dependencies in Node.js AND Cloudflare Workers.
 */

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export function createMcpToolkit({ name = 'agentmine-mcp', version = '1.0.0' } = {}) {
  const tools = new Map();

  function registerTool({ name: toolName, description = '', inputSchema = { type: 'object', properties: {} }, handler }) {
    if (!toolName || typeof handler !== 'function') {
      throw new Error('registerTool requires both name and handler function.');
    }
    tools.set(String(toolName), {
      name: String(toolName),
      description: String(description || ''),
      inputSchema,
      handler,
    });
  }

  function listTools() {
    return [...tools.values()].map(({ name: n, description, inputSchema }) => ({
      name: n,
      description,
      inputSchema,
    }));
  }

  async function handleJsonRpc(message, context = {}) {
    if (!message || typeof message !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request.' } };
    }
    const { id = null, method, params = {} } = message;

    // Notifications (no id) require no response body
    if (method === 'notifications/initialized' || (id === undefined && String(method || '').startsWith('notifications/'))) {
      return null;
    }

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name, version },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: listTools() },
      };
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      const tool = tools.get(toolName);
      if (!tool) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool "${toolName}".` },
        };
      }
      try {
        const res = await tool.handler(args, context);
        if (res && Array.isArray(res.content)) {
          return { jsonrpc: '2.0', id, result: res };
        }
        const text = typeof res === 'string' ? res : JSON.stringify(res, null, 2);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text }],
            structuredContent: typeof res === 'object' && res !== null ? res : { value: res },
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err?.message || String(err) }],
            structuredContent: { ok: false, error: err?.message || String(err), code: err?.code || 'ERROR' },
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method "${method}".` },
    };
  }

  /**
   * Attaches a newline-delimited JSON-RPC loop over Node stdin/stdout streams.
   */
  function attachStdio(stdin = process.stdin, stdout = process.stdout, context = {}) {
    let buffer = '';
    const onData = async (chunk) => {
      buffer += String(chunk || '');
      let nlIdx;
      while ((nlIdx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          const reply = await handleJsonRpc(msg, context);
          if (reply !== null) {
            stdout.write(`${JSON.stringify(reply)}\n`);
          }
        } catch (err) {
          stdout.write(
            `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err?.message || 'Parse error' } })}\n`
          );
        }
      }
    };
    stdin.on('data', onData);
    return () => stdin.off('data', onData);
  }

  return {
    registerTool,
    listTools,
    handleJsonRpc,
    attachStdio,
  };
}
