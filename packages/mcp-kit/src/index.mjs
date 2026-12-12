/**
 * @agentmine/mcp-kit — Zero-Dependency Layer-1 ($0) Model Context Protocol (MCP) Toolkit
 *
 * Extracted from agy-context-autopilot (src/mcp-server.mjs), shortforge-studio (studio-mcp.mjs),
 * and agentmine-browser-bridge (site/src/relay-do.js Streamable HTTP /mcp).
 *
 * Works with ZERO external npm dependencies in Node.js AND Cloudflare Workers.
 * Supports Tools, Resources, Prompts, JSON-RPC 2.0 single & batch requests,
 * schema argument validation, per-tool timeouts, and bounded Stdio transport.
 */

export const MCP_PROTOCOL_VERSION = '2025-03-26';

function validateArgumentsAgainstSchema(args, schema) {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (args[field] === undefined || args[field] === null || args[field] === '') {
      errors.push(`Missing required argument "${field}".`);
    }
  }
  const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : null;
  if (props) {
    for (const [key, def] of Object.entries(props)) {
      if (args[key] === undefined || args[key] === null) continue;
      const expected = def?.type;
      if (expected === 'string' && typeof args[key] !== 'string') {
        errors.push(`Argument "${key}" must be a string.`);
      } else if (expected === 'number' && (typeof args[key] !== 'number' || !Number.isFinite(args[key]))) {
        errors.push(`Argument "${key}" must be a finite number.`);
      } else if (expected === 'boolean' && typeof args[key] !== 'boolean') {
        errors.push(`Argument "${key}" must be a boolean.`);
      } else if (expected === 'array' && !Array.isArray(args[key])) {
        errors.push(`Argument "${key}" must be an array.`);
      } else if (expected === 'object' && (typeof args[key] !== 'object' || Array.isArray(args[key]))) {
        errors.push(`Argument "${key}" must be an object.`);
      }
      if (Array.isArray(def?.enum) && !def.enum.includes(args[key])) {
        errors.push(`Argument "${key}" must be one of: ${def.enum.join(', ')}.`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(args)) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) {
          errors.push(`Unknown argument "${key}" is not allowed.`);
        }
      }
    }
  }
  return errors;
}

function invokeWithTimeout(fn, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return Promise.resolve().then(fn);
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error(`MCP tool timed out after ${timeoutMs}ms.`);
      err.code = 'TOOL_TIMEOUT';
      reject(err);
    }, timeoutMs);
    Promise.resolve()
      .then(fn)
      .then(
        (v) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(e);
        }
      );
  });
}

export function createMcpToolkit({ name = 'agentmine-mcp', version = '1.0.0', defaultToolTimeoutMs = 30_000 } = {}) {
  const tools = new Map();
  const resources = new Map();
  const prompts = new Map();

  function registerTool({
    name: toolName,
    description = '',
    inputSchema = { type: 'object', properties: {} },
    timeoutMs = defaultToolTimeoutMs,
    handler,
  }) {
    if (!toolName || typeof handler !== 'function') {
      throw new Error('registerTool requires both name and handler function.');
    }
    tools.set(String(toolName), {
      name: String(toolName),
      description: String(description || ''),
      inputSchema,
      timeoutMs: Math.max(0, Number(timeoutMs ?? defaultToolTimeoutMs)),
      handler,
    });
  }

  function unregisterTool(toolName) {
    return tools.delete(String(toolName || ''));
  }

  function registerResource({ uri, name: resName = '', description = '', mimeType = 'text/plain', read }) {
    if (!uri || typeof read !== 'function') {
      throw new Error('registerResource requires both uri and read function.');
    }
    resources.set(String(uri), {
      uri: String(uri),
      name: String(resName || uri),
      description: String(description || ''),
      mimeType: String(mimeType || 'text/plain'),
      read,
    });
  }

  function registerPrompt({ name: promptName, description = '', arguments: argDefs = [], render }) {
    if (!promptName || typeof render !== 'function') {
      throw new Error('registerPrompt requires both name and render function.');
    }
    prompts.set(String(promptName), {
      name: String(promptName),
      description: String(description || ''),
      arguments: Array.isArray(argDefs) ? argDefs : [],
      render,
    });
  }

  function listTools() {
    return [...tools.values()].map(({ name: n, description, inputSchema }) => ({
      name: n,
      description,
      inputSchema,
    }));
  }

  function listResources() {
    return [...resources.values()].map(({ uri, name: n, description, mimeType }) => ({
      uri,
      name: n,
      description,
      mimeType,
    }));
  }

  function listPrompts() {
    return [...prompts.values()].map(({ name: n, description, arguments: argDefs }) => ({
      name: n,
      description,
      arguments: argDefs,
    }));
  }

  async function handleSingleJsonRpc(message, context = {}) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request.' } };
    }
    if (message.jsonrpc !== undefined && message.jsonrpc !== '2.0') {
      return { jsonrpc: '2.0', id: message.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC version; expected "2.0".' } };
    }

    const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
    const id = hasId ? message.id : null;
    const method = typeof message.method === 'string' ? message.method : '';
    const params = message.params && typeof message.params === 'object' ? message.params : {};

    if (!method) {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Missing JSON-RPC method.' } };
    }

    // Notifications (no id) require no response body
    if (method === 'notifications/initialized' || (!hasId && method.startsWith('notifications/'))) {
      return null;
    }

    if (method === 'initialize') {
      const capabilities = { tools: { listChanged: false } };
      if (resources.size > 0) capabilities.resources = { listChanged: false };
      if (prompts.size > 0) capabilities.prompts = { listChanged: false };
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities,
          serverInfo: { name, version },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: listTools() } };
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const args = params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments
        : {};
      const tool = tools.get(toolName);
      if (!tool) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool "${toolName}".` },
        };
      }
      const validationErrors = validateArgumentsAgainstSchema(args, tool.inputSchema);
      if (validationErrors.length > 0) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Invalid params: ${validationErrors.join(' ')}` },
        };
      }
      try {
        const res = await invokeWithTimeout(() => tool.handler(args, context), tool.timeoutMs);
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

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: listResources() } };
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '');
      const resDef = resources.get(uri);
      if (!resDef) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown MCP resource "${uri}".` } };
      }
      try {
        const out = await resDef.read(context);
        const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri: resDef.uri, mimeType: resDef.mimeType, text }],
          },
        };
      } catch (err) {
        return { jsonrpc: '2.0', id, error: { code: -32603, message: err?.message || 'Resource read failed.' } };
      }
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: listPrompts() } };
    }

    if (method === 'prompts/get') {
      const pName = String(params?.name || '');
      const pDef = prompts.get(pName);
      if (!pDef) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown MCP prompt "${pName}".` } };
      }
      try {
        const rendered = await pDef.render(params?.arguments || {}, context);
        const messages = Array.isArray(rendered)
          ? rendered
          : [{ role: 'user', content: { type: 'text', text: String(rendered || '') } }];
        return { jsonrpc: '2.0', id, result: { description: pDef.description, messages } };
      } catch (err) {
        return { jsonrpc: '2.0', id, error: { code: -32603, message: err?.message || 'Prompt render failed.' } };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method "${method}".` },
    };
  }

  async function handleJsonRpc(message, context = {}) {
    if (Array.isArray(message)) {
      if (message.length === 0) {
        return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid empty JSON-RPC batch.' } };
      }
      const replies = [];
      for (const item of message.slice(0, 64)) {
        const r = await handleSingleJsonRpc(item, context);
        if (r !== null) replies.push(r);
      }
      return replies.length > 0 ? replies : null;
    }
    return handleSingleJsonRpc(message, context);
  }

  /**
   * Attaches a bounded newline-delimited JSON-RPC loop over Node stdin/stdout streams.
   */
  function attachStdio(stdin = process.stdin, stdout = process.stdout, context = {}, { maxLineBytes = 2 * 1024 * 1024 } = {}) {
    let buffer = '';
    let chain = Promise.resolve();

    const processLine = async (line) => {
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
    };

    const onData = (chunk) => {
      buffer += String(chunk || '');
      if (Buffer.byteLength(buffer, 'utf8') > maxLineBytes && !buffer.includes('\n')) {
        buffer = '';
        stdout.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `Message exceeds maxLineBytes (${maxLineBytes}).` } })}\n`
        );
        return;
      }
      let nlIdx;
      while ((nlIdx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (!line) continue;
        if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
          stdout.write(
            `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `Message exceeds maxLineBytes (${maxLineBytes}).` } })}\n`
          );
          continue;
        }
        chain = chain.then(() => processLine(line));
      }
    };
    stdin.on('data', onData);
    return () => stdin.off('data', onData);
  }

  return {
    registerTool,
    unregisterTool,
    registerResource,
    registerPrompt,
    listTools,
    listResources,
    listPrompts,
    handleJsonRpc,
    attachStdio,
  };
}
