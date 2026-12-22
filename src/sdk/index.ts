import { z } from "zod";

export interface Context {
  readonly signal: AbortSignal;
}

export type Permission = "read" | "write";

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly permission: Permission;
  readonly inputSchema: z.ZodObject;
  readonly outputSchema: z.ZodObject;
  run(input: unknown, context: Context): Promise<Record<string, unknown>>;
}

export interface Connector {
  readonly id: string;
  readonly title: string;
  readonly tools: readonly Tool[];
}

// Accept field shapes so the SDK always controls unknown-key handling.
export function defineTool<I extends z.ZodRawShape, O extends z.ZodRawShape>(spec: {
  name: string;
  description: string;
  permission: Permission;
  input: I;
  output: O;
  execute(input: z.output<z.ZodObject<I>>, context: Context):
    z.input<z.ZodObject<O>> | Promise<z.input<z.ZodObject<O>>>;
}): Tool {
  const inputSchema = z.strictObject(spec.input);
  const outputSchema = z.strictObject(spec.output);
  return {
    name: spec.name,
    description: spec.description,
    permission: spec.permission,
    inputSchema,
    outputSchema,
    async run(value, context) {
      context.signal.throwIfAborted();
      const args = inputSchema.parse(value);
      const result = await spec.execute(args, context);
      context.signal.throwIfAborted();
      return outputSchema.parse(result);
    },
  };
}

export function defineConnector(spec: Connector): Connector {
  if (!/^[a-z][a-z0-9]*$/.test(spec.id) || !spec.title.trim() || !spec.tools.length) {
    throw new Error("Expected a lowercase connector ID, title and at least one tool");
  }
  const names = new Set<string>();
  for (const tool of spec.tools) {
    if (!/^[a-z][a-z0-9_]*$/.test(tool.name) || spec.id.length + tool.name.length + 1 > 64 ||
        !tool.description.trim() || !["read", "write"].includes(tool.permission)) {
      throw new Error("Invalid tool in " + spec.id);
    }
    if (names.has(tool.name)) throw new Error("Duplicate tool: " + tool.name);
    names.add(tool.name);
  }
  return spec;
}

export interface Policy {
  // The host supplies grants. A tool cannot enable itself through MCP.
  allowed(name: string, permission: Permission): boolean;
  confirmWrite?(name: string, input: unknown, context: Context): Promise<boolean>;
}

export function createRegistry(connectors: readonly Connector[], policy: Policy) {
  const entries = new Map<string, Tool>();
  const ids = new Set<string>();
  for (const connector of connectors) {
    const { id, tools } = defineConnector(connector);
    if (ids.has(id)) throw new Error("Duplicate connector: " + id);
    ids.add(id);
    for (const tool of tools) entries.set(id + "_" + tool.name, tool);
  }

  function allowed(name: string, tool: Tool) {
    return policy.allowed(name, tool.permission) === true &&
      (tool.permission === "read" || typeof policy.confirmWrite === "function");
  }

  return {
    list() {
      return [...entries].filter(([name, tool]) => allowed(name, tool))
        .map(([name, tool]) => ({
          name, description: tool.description, permission: tool.permission,
          inputSchema: tool.inputSchema, outputSchema: tool.outputSchema,
        }));
    },
    async call(name: string, input: unknown, context: Context) {
      const tool = entries.get(name);
      if (!tool || !allowed(name, tool)) throw new Error("Tool unavailable");
      context.signal.throwIfAborted();
      if (tool.permission === "write") {
        const snapshot = structuredClone(input);
        tool.inputSchema.parse(snapshot);
        const approved = await policy.confirmWrite?.(name, structuredClone(snapshot), context);
        if (approved !== true || !allowed(name, tool)) throw new Error("Write denied");
        return tool.run(snapshot, context);
      }
      return tool.run(input, context);
    },
  };
}

export type Registry = ReturnType<typeof createRegistry>;
