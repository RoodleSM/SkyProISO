/** "Criar conta / ativar plano grátis": guia para quem é novo. A conta e o plano grátis são criados pela NVIDIA no site dela. */
export const SIGNUP_URL = "https://www.nvidia.com/en-us/geforce-now/premium-memberships/";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};

export function openSignupGuide(openExternal: (url: string) => Promise<void>): void {
  if (document.getElementById("signup")) return;
  const dlg = el("dialog", "wifi"); dlg.id = "signup";
  const card = el("div", "wf-card"); dlg.append(card);
  const head = el("header", "wf-head"); const t = el("div", "wf-titles"); t.append(el("h3", "", "Criar conta e ativar o plano grátis"));
  head.append(t);
  const steps = el("ol", "su-steps");
  for (const s of [
    "Toque em “Abrir site da NVIDIA”. Ele abre a página oficial da NVIDIA (en-us) no navegador do sistema.",
    "Escolha o plano Free, crie sua conta NVIDIA (e-mail e senha) e confirme o e-mail que eles enviam.",
    "Entre no GeForce NOW com essa conta e aceite os termos. É ali que a NVIDIA ativa o plano grátis.",
    "Volte para o SKYPRO (F1 abre o menu; F2 minimiza o navegador) e toque em “Entrar com a NVIDIA”.",
  ]) steps.append(el("li", "", s));
  const note = el("p", "wf-state", "O plano grátis tem fila de espera e sessões de 1 hora, e a disponibilidade depende da sua região. Crie a conta no site da própria NVIDIA, não em parceiros regionais: o SKYPRO entra com a conta NVIDIA. A página abre em inglês (en-US) de propósito, mas o site pode mudar de versão pela sua localização: isso é decisão dele, e o app não troca IP nem servidor.");
  const msg = el("p", "wf-msg"); msg.hidden = true;
  const foot = el("footer", "wf-foot");
  const go = el("button", "wf-btn", "Abrir site da NVIDIA"); go.type = "button";
  const close = el("button", "wf-btn", "Fechar"); close.type = "button";
  foot.append(go, el("i", "wf-sp"), close);
  card.append(head, steps, note, msg, foot);
  document.body.append(dlg);

  go.addEventListener("click", async () => {
    msg.hidden = true;
    const d = (window as unknown as { gfnDesktop?: { launchApp?(o: { name: string; url: string }): Promise<{ ok: boolean }> } }).gfnDesktop;
    try {
      if (d?.launchApp) { const r = await d.launchApp({ name: "browser", url: SIGNUP_URL }); if (r.ok) { dlg.close(); return; } }
      await openExternal(SIGNUP_URL); dlg.close();
    } catch {
      try { window.open(SIGNUP_URL, "_blank", "noopener"); dlg.close(); }
      catch { msg.textContent = `Não consegui abrir o navegador. Abra este endereço em outro aparelho: ${SIGNUP_URL}`; msg.className = "wf-msg err"; msg.hidden = false; }
    }
  });
  close.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal(); go.focus();
}
