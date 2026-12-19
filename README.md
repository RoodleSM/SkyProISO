# SKYPRO

Primeira base de uma distribuição própria baseada no Debian 13 (trixie), com
uma sessão Wayland e interface SKYPRO em vez de um ambiente XFCE, MATE, LXQt ou
KDE.

## O que já está incluído

- ISO híbrida live e instalável com o instalador Debian em modo live.
- Firmware de rede Intel, Broadcom, Atheros e Realtek para ampliar o suporte Wi-Fi.
- Sessão SKYPRO iniciada pelo `greetd`.
- Área de trabalho própria com papel de parede vetorial, atalhos laterais,
  painel inferior, relógio e lançador de aplicativos.
- Navegador de arquivos simples implementado para a SKYPRO.
- Janela própria de configurações para escolher a cor de destaque.
- `labwc` como compositor Wayland leve para posicionar e controlar janelas; a
  aparência, área de trabalho, painel, lançador e configurações são do projeto
  SKYPRO.

## Gerar a ISO

### Pelo GitHub Actions

O workflow `Build SKYPRO ISO` compila a imagem e publica um artefato chamado
`SKYPRO-ISO-amd64`. Para baixar, abra a execução concluída na aba **Actions**
do repositório e selecione o artefato. Ele fica disponível por 90 dias.

### Em Debian 13

A compilação precisa ser feita em uma máquina Debian 13 ou em um ambiente Linux
Debian 13. Este diretório não gera a ISO diretamente no Windows.

```sh
sudo apt update
sudo apt install live-build debootstrap squashfs-tools xorriso grub-pc-bin \
  grub-efi-amd64-bin mtools dosfstools
chmod +x auto/config auto/build auto/clean \
  config/hooks/normal/010-skypro-session.hook.chroot
sudo ./auto/config
sudo ./auto/build
```

O arquivo ISO será criado na pasta atual ao final da compilação. O primeiro
boot live usa o usuário `user`; o instalador pode instalar essa mesma sessão em
disco. Em uma instalação concluída, entre com o usuário criado pelo instalador.

Abra `preview.html` em um navegador para ver a direção visual da área de
trabalho SKYPRO.

## Estrutura

- `auto/`: comandos reproduzíveis do live-build.
- `config/package-lists/`: pacotes da imagem.
- `config/includes.chroot/`: sessão, shell, tema, atalhos e papel de parede.
- `config/hooks/`: ativa o início da tela de login na imagem.

## Próximos passos

Esta é a primeira versão de trabalho da distro. A loja de aplicativos, jogos,
gestão completa de rede e áudio, atualizações OTA e uma identidade visual de
boot ainda podem evoluir em iterações seguintes.
