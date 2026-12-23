# SKYPRO Desktop

Cliente **não oficial** para o GeForce NOW (stream por WebRTC) para **PC** (Windows, Linux e macOS), feito com **Electron + TypeScript**.
Baseado no protocolo estudado no [OpenNOW](https://github.com/OpenCloudGaming/OpenNOW) (MIT). Use a sua própria conta NVIDIA.

> Não é afiliado à NVIDIA. Nunca foi testado contra o serviço real (o ambiente de desenvolvimento não alcança os servidores deles):
> os testes cobrem o protocolo, o motor e o fluxo completo contra um servidor simulado.

## Recursos

- Sem tela de login inicial: o app abre na Início e o login fica na aba **Conta** (código/QR, foto e nome do perfil). A Loja funciona sem login; biblioteca e jogos pedem login.
- Login por código/QR (device flow da NVIDIA); tokens guardados com `safeStorage` (DPAPI no Windows, Keychain no macOS, libsecret no Linux).
- Catálogo público de jogos + busca; iniciar por ID de app.
- **Minha biblioteca + Contas de jogos** (Configurações → *Contas de jogos*): Epic, Ubisoft, GOG, Xbox, Battle.net etc. Steam só sincroniza.
- Stream WebRTC (H.264/H.265) com teclado, mouse e gamepad pelos canais de dados do GFN.
- Mouse capturado ao clicar no vídeo; controles USB/Bluetooth pela Gamepad API (até 4, botão Guide abre o menu).
- Gamepad virtual e trackpad por toque (para telas touch) vêm desligados; dá para ligar em Configurações.
- Animações e modo gelatina (Configurações → Aparência).
- Sair pelo menu encerra a sessão na nuvem. Se a conexão cair ou o app fechar, a sessão **continua aberta**: ao voltar aparece "Retomar/Encerrar".

**Interface:** layout inspirado no OpenNOW (as cores continuam as do SKYPRO, preto e vermelho): barra lateral compacta só com ícones (botão expande com os nomes), topo com busca, card grande "Continuar jogando" com a arte do jogo de fundo, capas 2:3 com botão Jogar ao passar o mouse, filtros em chips e barra de atalhos embaixo. Login em duas colunas. O estilo fica em `src/renderer/desktop.css`, por cima do `styles.css` base. A roda do mouse rola as fileiras horizontais.

**Menu rápido (F1 ou botão Guide do controle):** estilo PS5, dentro e fora do jogo. No jogo: Voltar, **Minimizar jogo** (a sessão continua na nuvem e dá para retomar), Teclado, Estatísticas, Ajustes do jogo, Wi-Fi, Bluetooth, Configurações e Encerrar. Fora do jogo: Início, Biblioteca, Loja, Conta, Wi-Fi, Bluetooth, Navegador, Configurações e Sair, mais o cartão Retomar. Com o menu aberto, o jogo não recebe teclado nem controle. A sessão minimizada ou caída fica salva localmente por 45 min, então o **Retomar** aparece mesmo se a rede demorar a voltar (a consulta é repetida). A nuvem da NVIDIA decide por quanto tempo a sessão fica aberta.

**Atalhos:** F1 menu rápido · busca · Enter joga o jogo em destaque · Ctrl+K busca na Loja · F3 estatísticas · F11 tela cheia · Ctrl+Shift+Q menu de saída · Esc volta/fecha janelas (no stream o Esc vai para o jogo).

## SkyOS: ISO bootável para PC Intel

O repositório também gera uma ISO (Debian 13 + Cage) que liga direto no SKYPRO em tela cheia, no estilo do modo jogo do SteamOS. Ele tem tela gráfica de Wi-Fi e de Bluetooth dentro do app (NetworkManager e BlueZ). Veja `iso/README.md`. No GitHub: **Actions → ISO → Run workflow**.

## Como funciona

```
Renderer (TypeScript)                       Processo principal (electron/main.cjs)
 UI + AppController + engine (CloudMatch,    HTTP e WebSocket com Origin/User-Agent/subprotocolo livres
 sinalização, SDP, input) + RTCPeerConnection  safeStorage, tela cheia, bloqueio de suspensão, vínculo de contas
        └──────── preload.cjs (contextBridge, sandbox) ────────┘
```

O renderer não consegue definir `Origin` nem o subprotocolo do WebSocket de sinalização nem escapar do CORS; por isso a rede da NVIDIA passa
pelo processo principal. O HTTP só fala com `nvidia.com`, `nvidiagrid.net`, `geforcenow.com` e `geforce.com`. O WebRTC roda no renderer.

## Rodar e gerar instaladores

Requisitos: Node ≥ 20 (o CI usa 22).

```bash
npm install
npm run typecheck && npm test   # 64 testes
npm run desktop                 # build + abre o app
npm run desktop:dist:win        # instalador + portátil (.exe) em release/
npm run desktop:dist            # AppImage/.deb (Linux) ou dmg (macOS)
```

Sem instalar nada: suba no GitHub e o workflow `.github/workflows/desktop.yml` gera Windows e Linux (Actions → Artifacts; com tag `v*` anexa à release).
Os executáveis não são assinados (aviso do SmartScreen na primeira abertura).

## Limites conhecidos

- Biblioteca/contas usam GraphQL (games.geforce.com) e ALS (als.geforcenow.com) como o OpenNOW; também não testados ao vivo.
- Se algo falhar no login/sessão, os suspeitos são os cabeçalhos do CloudMatch e o endereço de sinalização.
- O teclado virtual é próprio do app (layout US); acentos dependem do layout em Configurações. Rumble do controle físico não é repassado.

## Licença

MIT (ver `LICENSE`; troque o titular pelo seu nome). Contém ideias/constantes de protocolo do OpenNOW (MIT, © 2025 Zortos), ver `LICENSE-OpenNOW` e `NOTICE.md`.
