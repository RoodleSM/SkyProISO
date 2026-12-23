import type { Progress } from "../core/api.js";

/** Texto de progresso. Steps de assento do CloudMatch conforme docs/session-start-progress.md do OpenNOW. */
export function progressText(p: Progress): { title: string; detail: string } {
  const step = p.seatSetupStep;
  const queued = p.queuePosition !== undefined && p.queuePosition > 0;
  if (step === 5) return { title: "Limpando a sessão anterior…", detail: "" };
  if (step === 6) return { title: "Aguardando o armazenamento na nuvem…", detail: "" };
  if (queued) return { title: "Na fila de espera", detail: `Posição ${p.queuePosition}` };
  if (step === 0) return { title: "Conectando ao GeForce NOW…", detail: "" };
  if (step === 1) return { title: "Aguardando uma máquina disponível…", detail: "" };
  if (step === 2 || step === 3 || step === 4) return { title: "Configurando a máquina na nuvem…", detail: "" };
  if (p.phase === "ready" || p.phase === "streaming") return { title: "Abrindo o stream…", detail: "" };
  return { title: "Preparando o jogo…", detail: "" };
}

/** O Electron prefixa erros de IPC; devolve só a mensagem útil. */
export function cleanError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}
