import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createRegistry, defineConnector, defineTool } from "switchboard-mcp";
import helpdesk from "../dist/connectors/helpdesk/connector.js";

const ctx = { signal: new AbortController().signal };
const allow = { allowed: () => true };
const tool = (execute, permission = "read") => defineTool({
  name: "echo", description: "Test", permission,
  input: { value: z.string() }, output: { value: z.string() }, execute,
});
const fixture = entry => defineConnector({ id: "sample", title: "Test", tools: [entry] });

test("namespaces tools and rejects duplicates and invalid IDs", () => {
  const echo = tool(value => value);
  const a = fixture(echo);
  const b = defineConnector({ ...a, id: "other" });
  assert.deepEqual(createRegistry([a,b], allow).list().map(t => t.name), ["sample_echo", "other_echo"]);
  assert.throws(() => createRegistry([a,a], allow), /Duplicate connector/);
  assert.throws(() => defineConnector({ ...a, tools: [echo, echo] }), /Duplicate tool/);
  assert.throws(() => defineConnector({ ...a, id: "a_b" }), /lowercase/);
});

test("hidden tools cannot be invoked by name, including after revocation", async () => {
  let enabled = true;
  const registry = createRegistry([helpdesk], { allowed: () => enabled });
  assert.equal(registry.list().length, 2);
  enabled = false;
  assert.deepEqual(registry.list(), []);
  for (const name of ["helpdesk_get", "unknown", "__proto__"]) {
    await assert.rejects(registry.call(name, { id: "HD-101" }, ctx), /unavailable/);
  }
});

test("invalid inputs never execute and extra output fields are rejected", async () => {
  let calls = 0;
  const registry = createRegistry([fixture(tool(args => {
    calls++;
    return { ...args, unexpected: true };
  }))], allow);
  for (const input of [{}, { value: 1 }, { value: "x", extra: true }]) {
    await assert.rejects(registry.call("sample_echo", input, ctx), z.ZodError);
  }
  assert.equal(calls, 0);
  await assert.rejects(registry.call("sample_echo", { value: "x" }, ctx), z.ZodError);
  assert.equal(calls, 1);
});

test("writes require confirmation bound to a snapshot and renewed authorization", async () => {
  const writes = [];
  const connector = fixture(tool(args => { writes.push(args.value); return args; }, "write"));
  const invoke = (policy, args) => createRegistry([connector], policy).call("sample_echo", args, ctx);
  const args = { value: "original" };
  assert.deepEqual(createRegistry([connector], allow).list(), []);
  await assert.rejects(invoke(allow, args), /unavailable/);
  await assert.rejects(invoke({ ...allow, confirmWrite: async () => false }, args), /denied/);
  let granted = true;
  await assert.rejects(invoke({
    allowed: () => granted, confirmWrite: async () => { granted = false; return true; },
  }, args), /denied/);
  await invoke({ ...allow, confirmWrite: async (name, snapshot) => {
    assert.equal(name, "sample_echo");
    assert.equal(snapshot.value, "original");
    args.value = "changed";
    return true;
  } }, args);
  assert.deepEqual(writes, ["original"]);
});

test("aborted calls stop before invoking a connector and propagate the signal", async () => {
  const controller = new AbortController();
  const context = { signal: controller.signal };
  let calls = 0;
  const registry = createRegistry([fixture(tool((args, { signal }) => {
    calls++;
    assert.equal(signal, context.signal);
    controller.abort();
    return args;
  }))], allow);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(registry.call("sample_echo", { value: "x" }, context), { name: "AbortError" });
  }
  assert.equal(calls, 1);
});
