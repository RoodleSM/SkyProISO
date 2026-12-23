export {};
/** Botão Música: abre o Spotify. Sem o app instalado, oferece instalar (Flatpak) ou usar o Spotify Web. */
interface SpotifyBridge {
  launchApp(o: { name: string }): Promise<{ ok: boolean; already?: boolean; err?: string }>;
  spotifyInstall(): Promise<{ ok: boolean; err?: string }>;
}
const bridge = (window as unknown as { gfnDesktop?: Partial<SpotifyBridge> }).gfnDesktop;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
function toast(text: string) {
  const t = el("div", "toast show", text); t.setAttribute("role", "status");
  document.body.append(t); setTimeout(() => t.remove(), 4000);
}

async function launch(): Promise<boolean> {
  const r = await bridge!.launchApp!({ name: "spotify" }).catch(() => ({ ok: false, err: "error" } as { ok: boolean; already?: boolean; err?: string }));
  if (r.ok) { toast(r.already ? "Voltando ao Spotify…" : "Abrindo o Spotify…"); return true; }
  if (r.err === "missing") { showMissing(); return false; }
  toast("Não consegui abrir o Spotify.");
  return false;
}

function showMissing() {
  const dlg = el("dialog", "wifi"); dlg.id = "spotify-missing";
  const card = el("div", "wf-card"); dlg.append(card);
  const head = el("header", "wf-head"); head.append(el("div", "wf-titles")); head.firstElementChild!.append(el("h3", "", "Spotify não instalado"));
  const info = el("p", "wf-state", "Instale o Spotify agora (precisa de internet) ou use o Spotify Web no navegador. Depois de entrar na sua conta, este aparelho aparece no Spotify do celular (Spotify Connect) e você controla a música por lá.");
  const msg = el("p", "wf-msg"); msg.hidden = true;
  const foot = el("footer", "wf-foot");
  const install = el("button", "wf-btn", "Instalar Spotify"); install.type = "button";
  const web = el("button", "wf-btn", "Abrir Spotify Web"); web.type = "button";
  const close = el("button", "wf-btn", "Fechar"); close.type = "button";
  foot.append(install, web, el("i", "wf-sp"), close);
  card.append(head, info, msg, foot); document.body.append(dlg);
  const say = (t: string, kind = "") => { msg.textContent = t; msg.hidden = !t; msg.className = "wf-msg " + kind; };
  const busy = (b: boolean) => { for (const x of [install, web]) x.disabled = b; dlg.classList.toggle("busy", b); };
  install.addEventListener("click", async () => {
    busy(true); say("Instalando o Spotify… isso pode levar alguns minutos.");
    const r = await bridge!.spotifyInstall!().catch(() => ({ ok: false, err: "error" } as { ok: boolean; err?: string }));
    busy(false);
    if (r.ok) { dlg.close(); await launch(); }
    else say(r.err === "noflatpak" ? "O instalador (Flatpak) não está disponível neste sistema. Use o Spotify Web." : "Não foi possível instalar. Confira a internet e tente de novo.", "err");
  });
  web.addEventListener("click", async () => {
    const r = await bridge!.launchApp!({ name: "spotify-web" }).catch(() => ({ ok: false } as { ok: boolean }));
    if (r.ok) dlg.close(); else say("O navegador não está disponível neste sistema.", "err");
  });
  close.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

window.addEventListener("skypro:spotify", (e) => {
  e.preventDefault();
  if (!bridge?.launchApp) { window.open("https://open.spotify.com", "_blank", "noopener"); return; }
  void launch();
});
