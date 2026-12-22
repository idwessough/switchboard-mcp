import { readdir, writeFile } from "node:fs/promises";

const src = new URL("../src/", import.meta.url);
const folders = await readdir(new URL("connectors/", src), { withFileTypes: true });
const ids = folders.filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
const lines = ids.map((id, i) => {
  if (!/^[a-z][a-z0-9]*$/.test(id)) throw new Error("Invalid connector directory: " + id);
  return 'import c' + i + ' from "./connectors/' + id + '/connector.js";';
});
lines.push("export const connectors = [" + ids.map((_, i) => "c" + i).join(", ") + "];");
await writeFile(new URL("catalog.generated.ts", src), lines.join("\n") + "\n");
