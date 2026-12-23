# SkyOS (ISO para PC Intel)

Sistema Linux mínimo (Debian 13) que liga direto no **SKYPRO** em tela cheia, no estilo do modo jogo do SteamOS.
Roda ao vivo a partir do pendrive, e também pode ser **instalado no disco** pelo botão **Instalar** (Calamares).

## Gerar a ISO

No GitHub: **Actions → ISO → Run workflow**. Em 15 a 30 minutos a ISO (`SkyOS-intel-amd64.iso`, ~1,5 GB) aparece em **Artifacts**.

## Usar

1. Grave no pendrive com o [Rufus](https://rufus.ie) (modo **DD**) ou o [balenaEtcher](https://etcher.balena.io).
2. Inicie o PC pelo pendrive (UEFI). Se não iniciar, desative o *Secure Boot* na BIOS.
3. O SKYPRO abre sozinho. Entre com a conta NVIDIA pelo **código/QR** (o PC não tem navegador: abra o endereço no celular).

| Tecla | O que faz |
| --- | --- |
| Wi-Fi | Se não houver internet ao ligar, a tela **Conectar ao Wi-Fi** abre sozinha. Depois, use o botão Wi-Fi na barra lateral (ou na tela de login). Cabo de rede funciona sem configurar. |
| Bluetooth | Botão **Bluetooth** na barra lateral (ou o ícone da barra de baixo): lista controles, teclados, mouses e fones, e pareia com um clique. Teclados que pedem um código mostram o código na tela. |
| Conta | Aba **Conta**: entrar com a NVIDIA (código/QR), foto e nome do perfil. O app abre direto na Início, sem tela de login. |
| F1 | Menu do SKYPRO, **em qualquer app** (SKYPRO, Navegador ou Spotify). O app que estava na frente fica minimizado, rodando. |
| F2 | Minimiza o app atual e volta ao SKYPRO, sem abrir o menu |
| Teclas de mídia | Play/Pause, Próxima e Anterior controlam o Spotify |
| Ctrl+Alt+F2 | Plano B: conectar no Wi-Fi em modo texto (`nmtui`), caso a tela do app não abra. |
| Ctrl+Alt+F1 | Volta para o SKYPRO |
| Sair pelo menu do app | Desliga o PC |

## OBS Studio

Já vem instalado. O ícone de gravação no menu F1 abre (ou volta para) o OBS, na área de trabalho 5, e F2 minimiza sem fechar. A captura de tela usa o portal do sway (`xdg-desktop-portal-wlr`) com PipeWire: no OBS, adicione a fonte "Captura de tela (PipeWire)" e escolha a tela. Para transmitir no TikTok ou outro serviço, use a URL do servidor e a chave de transmissão que o próprio serviço fornece.

## Navegador com abas

O Firefox abre com abas e barra de endereço (sem o modo quiosque), ocupando a tela toda. Ctrl+T abre aba, Ctrl+W fecha, Ctrl+Tab alterna. Páginas abertas por outros botões (Spotify Web, criar conta) entram como nova aba.

## Criar conta NVIDIA

Na tela de login, "Sou novo" abre `nvidia.com/en-us/geforce-now/premium-memberships/` no Navegador. Se não houver outro Firefox aberto, páginas da NVIDIA abrem num perfil próprio (`~/.skyos/nvidia-profile`) com idioma preferido en-US. Isso só evita troca de versão por idioma do navegador; não muda IP nem localização. Há sempre um Firefox só: páginas novas vão para ele como nova aba (se estiver travado, ele é reiniciado).

## Tela de inicialização

O boot é silencioso (`quiet splash loglevel=3`) e mostra a tela do SKYPRO (Plymouth: arte, nome e indicador girando) no lugar das mensagens. O tema fica em `usr/share/plymouth/themes/skyos/`. O sistema instalado herda os mesmos parâmetros pelo `grubcfg.conf` do Calamares. Para ver as mensagens ao depurar, no menu de boot edite a linha do kernel e troque `quiet splash` por `nosplash`.

## Apps e janelas

O SKYPRO roda no **sway** (um app por vez, em tela cheia, cada um na sua área de trabalho: 1 SKYPRO, 2 Navegador, 3 Spotify, 4 Instalador). **Minimizar** é voltar ao SKYPRO: o app continua aberto (o Spotify segue tocando e o Navegador mantém as abas). **Restaurar** é tocar no ícone do app no menu F1. O menu também tem o cartão **Spotify** com música/artista atuais e os botões anterior, play/pause e próxima. Se o sway não abrir, o sistema cai no Cage (sem janelas nem F1 global).

## Navegador e instalador

Na barra lateral, depois da **Loja**, ficam dois botões: **Navegador** (Firefox em tela cheia) e **Instalar** (Calamares). Ao fechar o programa, você volta para o SKYPRO. Os botões só aparecem na ISO.

## Salvar o login (save no pendrive)

Com a ISO já gravada, abra o terminal (Ctrl+Alt+F2) e rode `sudo skyos-criar-save`. Ele cria uma partição extra no espaço livre do pendrive com a home, as redes Wi-Fi e o Bluetooth. No próximo boot o login já fica salvo. Se o pendrive foi gravado no modo DD e não tem espaço livre, use um pendrive maior que a ISO.

## Instalar no disco

Clique em **Instalar** e siga o Calamares. O sistema instalado já abre o SKYPRO sozinho e o login fica salvo no disco. O Calamares apaga o disco que você escolher: confira antes.

## Latência

A imagem já vem ajustada para o stream: economia de energia do Wi-Fi desligada, CPU em modo desempenho e decodificação de vídeo por hardware (VA-API) pedida ao Chromium. O app já zera o buffer de jitter do WebRTC. Para o melhor resultado, use **cabo de rede** ou Wi-Fi de 5 GHz. A tecla F3 mostra as estatísticas do stream para comparar.

## Limites (versão inicial)

- **Só Intel** (placas de vídeo integradas e Arc). Outros fabricantes não têm os drivers de vídeo incluídos.
- **Ao vivo sem save:** o login e o Wi-Fi somem ao reiniciar. Crie o save (abaixo) ou instale no disco.
- A senha do Wi-Fi (e o nome do perfil) são digitados num **teclado físico** (ainda não há teclado na tela). Mouse e teclado USB ou Bluetooth funcionam.
- **Ainda não foi testada em hardware real.** A receita foi escrita conforme os manuais do Debian 13, mas o primeiro boot pode revelar ajustes (drivers, resolução, áudio). Mande o que aparecer.

## Como é feita

`auto/config` define a imagem (`lb config`), `config/package-lists` lista os pacotes, o `.deb` do SKYPRO entra por `config/packages.chroot`,
`config/includes.chroot_after_packages` traz os scripts de sessão (`skyos-session`, `skyos-wifi`) e o hook `0100-skyos.hook.chroot` faz os ajustes finais.
O usuário `sky` é criado no hook (sem senha) e entra sozinho nos terminais (autologin do `live-config`, com `username=sky`). O `.bash_profile` dele abre o Cage com o app no tty1.
Se o Cage falhar, o terminal fica aberto com a mensagem de erro em vez de ficar reiniciando.
