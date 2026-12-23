import type { AuthProfile } from "./profile.js";
import type { StreamSettings } from "../engine/types.js";
import type { AccountConnection, SyncPhase } from "../engine/library.js";
export type { AccountConnection, SyncPhase };

export interface Game {
  id: string; title: string; store: string; imageUrl?: string;
  /** ID alternativo para tentar se a GFN recusar o principal (ENTITLEMENT). */
  altId?: string;
  /** Só no catálogo da loja. */
  genres?: string[]; free?: boolean; optimized?: boolean; order?: number;
}
export interface Challenge { userCode: string; verificationUri: string; verificationUriComplete: string; expiresAt: number }
export interface Progress { phase: string; queuePosition?: number; seatSetupStep?: number }
export interface PreparedSession {
  sessionId: string;
  appId: string;
  iceServers: { urls: string[]; username?: string; credential?: string }[];
}
export type SignalingIncoming =
  | { type: "offer"; sdp: string }
  | { type: "candidate"; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }
  | { type: "closed"; reason: string };

export interface GfnApi {
  auth: {
    status(): Promise<{ signedIn: boolean }>;
    /** Nome, e-mail e foto da conta NVIDIA (o que o login informar); null se não houver login. */
    profile(): Promise<AuthProfile | null>;
    login(resume?: boolean): Promise<void>;
    hasPending(): Promise<boolean>;
    cancel(): Promise<void>;
    logout(): Promise<void>;
    onChallenge(cb: (c: Challenge) => void): () => void;
  };
  openExternal(url: string): Promise<void>;
  catalog: { list(query: string): Promise<Game[]> };
  /** Jogos que a conta possui nas lojas vinculadas (Steam, Epic, Ubisoft...). */
  library: { list(): Promise<Game[]>; storeClient(): Promise<{ id: string; title: string }> };
  accounts: {
    list(): Promise<AccountConnection[]>;
    /** Abre o login da loja no navegador e espera a NVIDIA confirmar o vínculo. */
    link(provider: string): Promise<AccountConnection>;
    cancelLink(): Promise<void>;
    sync(provider: string): Promise<{ phase: SyncPhase; account?: AccountConnection }>;
    unlink(provider: string): Promise<AccountConnection | undefined>;
  };
  session: {
    prepare(appId: string, title: string | undefined): Promise<PreparedSession>;
    cancel(): Promise<void>;
    stop(): Promise<void>;
    /** Sessão que ficou aberta na nuvem, se houver. */
    remote(): Promise<{ appId: string; phase: string } | null>;
    endRemote(): Promise<void>;
    /** Solta o controle local sem apagar a sessão na nuvem (queda de conexão/segundo plano). */
    release(): Promise<void>;
    onProgress(cb: (p: Progress) => void): () => void;
  };
  signaling: {
    open(): Promise<void>;
    sendInfo(width: number, height: number): void;
    sendPeer(payload: unknown): void;
    close(): void;
    onMessage(cb: (m: SignalingIncoming) => void): () => void;
    onError(cb: (message: string) => void): () => void;
  };
  settings: { get(): Promise<StreamSettings>; set(partial: Partial<StreamSettings>): Promise<StreamSettings> };
  setFullscreen(on: boolean): void;
}

/** API do app: contrato base + voltar (Esc), vibração (sem efeito no PC) e sair. */
export interface MobileApi extends GfnApi {
  onBack(cb: () => void): () => void;
  vibrate(ms: number): void;
  exitApp(): void;
  /** Só no PC: alterna tela cheia (F11). */
  toggleFullscreen?(): void;
}

declare global { interface Window { gfn: MobileApi } }
