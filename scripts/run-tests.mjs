// Roda os testes compilados sem depender de glob do shell/Node (Node 20 e Windows não expandem "*.test.js").
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
const dir = "dist-test/test";
const files = readdirSync(dir).filter((f) => f.endsWith(".test.js")).map((f) => `${dir}/${f}`);
if (!files.length) { console.error(`Nenhum teste encontrado em ${dir}`); process.exit(1); }
process.exit(spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" }).status ?? 1);
