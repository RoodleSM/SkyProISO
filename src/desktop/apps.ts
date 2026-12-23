/** Botões "Navegador" e "Instalar" na barra lateral (SkyOS). Só aparecem na ISO (modo kiosk) e se o programa existir. */
interface AppsBridge {
  appsAvailable(): Promise<{ browser: boolean; installer: boolean }>;
  launchApp(o: { name: "browser" | "installer" | "discord" }): Promise<{ ok: boolean; already?: boolean; err?: string }>;
  on(event: string, cb: (data: unknown) => void): () => void;
}
const bridge = (window as unknown as { gfnDesktop?: Partial<AppsBridge> }).gfnDesktop;

const BROWSER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 12h17M12 3c2.6 2.4 4 5.6 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.6-4-9s1.4-6.6 4-9z" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const INSTALL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0l-4-4m4 4l4-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';

function toast(text: string) {
  const t = document.createElement("div");
  t.className = "toast show"; t.textContent = text; t.setAttribute("role", "status");
  document.body.append(t); setTimeout(() => t.remove(), 4000);
}

async function init() {
  if (!bridge?.appsAvailable || !bridge.launchApp) return;
  const avail = await bridge.appsAvailable().catch(() => ({ browser: false, installer: false }));
  if (!avail.browser && !avail.installer) return; // fora da ISO (Windows, Linux comum): não mostra nada

  const store = document.getElementById("nav-store");
  if (!store) return;
  const mk = (id: string, label: string, icon: string, name: "browser" | "installer" | "discord") => {
    const b = document.createElement("button");
    b.className = "nav"; b.id = id; b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
    b.innerHTML = `${icon}<span>${label}</span>`;
    b.addEventListener("click", async () => {
      if (b.disabled) return;
      b.disabled = true; b.classList.add("busy");
      const r = await bridge.launchApp!({ name }).catch(() => ({ ok: false } as { ok: boolean }));
      if (!r.ok) toast(`Não consegui abrir o ${label.toLowerCase()}.`);
      b.disabled = false; b.classList.remove("busy"); // continua clicável para voltar ao app depois do F1/F2
    });
    return b;
  };
  // Ordem na barra: ... Loja, Navegador, Instalar ... (inserimos depois da Loja)
  let anchor: HTMLElement = store;
  if (avail.browser) { const b = mk("btn-browser", "Navegador", BROWSER_ICON, "browser"); anchor.after(b); anchor = b; }
  if (avail.browser) { const b = mk("btn-discord", "Discord", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H10l-5 4v-4H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>', "discord"); anchor.after(b); anchor = b; }
  if (avail.installer) { const b = mk("btn-installer", "Instalar", INSTALL_ICON, "installer"); anchor.after(b); anchor = b; }

  // Quando o programa fecha, o botão volta a funcionar.
  bridge.on?.("appClosed", (d) => {
    const name = (d as { name?: string } | undefined)?.name;
    const el = document.getElementById(name === "browser" ? "btn-browser" : "btn-installer") as HTMLButtonElement | null;
    if (el) { el.disabled = false; el.classList.remove("busy"); }
  });
}
void init();
