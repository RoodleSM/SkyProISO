export interface PluginListenerHandle { remove(): Promise<void> }

export interface HttpRequest { url: string; method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }
export interface HttpResponse { status: number; headers: Record<string, string>; body: string }

/** Contrato da ponte nativa. No PC é implementada em electron/main.cjs (via preload). */
export interface GfnNativePlugin {
  /** HTTP nativo (OkHttp): sem CORS e com User-Agent/Origin livres. */
  http(req: HttpRequest): Promise<HttpResponse>;
  /** WebSocket nativo: permite Origin e subprotocolo (o WebView não permite). */
  wsOpen(o: { id: string; url: string; protocols: string[]; headers: Record<string, string>; timeoutMs: number }): Promise<void>;
  wsSend(o: { id: string; text: string }): Promise<void>;
  wsClose(o: { id: string }): Promise<void>;
  /** Cofre do sistema (safeStorage) para os tokens. */
  secureGet(o: { key: string }): Promise<{ value: string | null }>;
  secureSet(o: { key: string; value: string }): Promise<void>;
  secureRemove(o: { key: string }): Promise<void>;
  /** Abre página https da NVIDIA no navegador do sistema. */
  openExternal(o: { url: string }): Promise<void>;
  /** Abre o login de uma loja (https de qualquer domínio) — só chamado com a URL devolvida pela NVIDIA. */
  openLoginPage(o: { url: string }): Promise<void>;
  /** Listener em 127.0.0.1 para o retorno do login da loja; devolve a porta usada. */
  linkListen(o: { ports: number[] }): Promise<{ port: number }>;
  linkStop(): Promise<void>;
  /** Tela cheia + tela sempre ligada durante o stream. */
  setImmersive(o: { on: boolean }): Promise<void>;
  /** Sem efeito no PC. */
  vibrate(o: { ms: number }): Promise<void>;
  addListener(event: "wsMessage", cb: (e: { id: string; text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "linkCallback", cb: (e: { platform?: string; error?: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "wsClose", cb: (e: { id: string; code: number }) => void): Promise<PluginListenerHandle>;
}
