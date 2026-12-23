/** Conforto de mouse no PC: a roda rola as fileiras horizontais e Ctrl+K abre a busca da Loja. */
document.addEventListener("wheel", (e) => {
  if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  const row = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".hrow, .recent, .cats");
  if (!row || row.scrollWidth <= row.clientWidth) return;
  const max = row.scrollWidth - row.clientWidth;
  const next = Math.min(max, Math.max(0, row.scrollLeft + e.deltaY));
  if (next === row.scrollLeft) return; // já no limite: deixa a página rolar
  e.preventDefault();
  row.scrollLeft = next;
}, { passive: false });

window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyK") return;
  const lib = document.getElementById("view-library");
  if (!lib || lib.hidden) return;
  e.preventDefault();
  document.getElementById("nav-store")?.click();
  setTimeout(() => document.getElementById("search")?.focus(), 0);
});

// ---- atalhos no estilo OpenNOW: "/" busca, Enter joga o jogo em destaque, Enter na busca da Início abre a Loja ----
const typing = (el: Element | null) => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable);
const libraryOpen = () => { const l = document.getElementById("view-library"); return !!l && !l.hidden && !document.querySelector("dialog[open]"); };

window.addEventListener("keydown", (e) => {
  if (!libraryOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/" && !typing(document.activeElement)) {
    e.preventDefault();
    const home = !document.getElementById("page-home")?.hidden;
    document.getElementById(home ? "home-search" : "search")?.focus();
  } else if (e.key === "Enter" && document.activeElement === document.body) {
    const start = document.getElementById("chero-start");
    if (start && !document.getElementById("chero")?.hidden && !document.getElementById("page-home")?.hidden) { e.preventDefault(); start.click(); }
  }
});

document.getElementById("home-search")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const input = e.currentTarget as HTMLInputElement;
  const q = input.value.trim();
  document.getElementById("nav-store")?.click();
  setTimeout(() => {
    const s = document.getElementById("search") as HTMLInputElement | null;
    if (!s) return;
    s.value = q; s.dispatchEvent(new Event("input", { bubbles: true })); s.focus();
    input.value = "";
  }, 0);
});

// ---- sidebar: botão expande/recolhe e lembra a escolha ----
{
  const KEY = "skypro.sidebar";
  const lib = document.getElementById("view-library");
  const btn = document.getElementById("sb-toggle");
  const apply = (open: boolean) => { lib?.classList.toggle("sb-open", open); btn?.setAttribute("aria-label", open ? "Recolher menu" : "Expandir menu"); btn?.setAttribute("title", open ? "Recolher menu" : "Expandir menu"); };
  try { apply(localStorage.getItem(KEY) === "1"); } catch { /* sem armazenamento */ }
  btn?.addEventListener("click", () => { const open = !lib?.classList.contains("sb-open"); apply(open); try { localStorage.setItem(KEY, open ? "1" : "0"); } catch { /* ignora */ } });
}
