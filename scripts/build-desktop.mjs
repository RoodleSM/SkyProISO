// Empacota o mesmo app web para o Electron (PC) em www-desktop/.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

rmSync("www-desktop", { recursive: true, force: true });
mkdirSync("www-desktop", { recursive: true });
await build({
  entryPoints: ["src/desktop/boot.ts"],
  outfile: "www-desktop/renderer.js",
  bundle: true, format: "iife", platform: "browser", target: "chrome120", sourcemap: false, minify: process.argv.includes("--production"),
  alias: { "node:events": require.resolve("events/"), events: require.resolve("events/") },
  inject: ["scripts/buffer-shim.mjs"],
  define: { global: "globalThis" },
  logLevel: "info",
});
for (const f of ["styles.css", "desktop.css", "controller.webp", "skypro.png", "moon.webp"]) cpSync(`src/renderer/${f}`, `www-desktop/${f}`);
// O HTML é o mesmo do celular; só os textos mudam.
const html = readFileSync("src/renderer/index.html", "utf8")
  .replace("Seus jogos da nuvem, no celular.", "Seus jogos da nuvem, no PC.")
  .replace("Faça login e toque em confirmar.", "Faça login e clique em confirmar.");
writeFileSync("www-desktop/index.html", html);
