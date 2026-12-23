# Aviso e origem

- Projeto **não oficial** e não afiliado à NVIDIA. "GeForce NOW" e "NVIDIA" são marcas da NVIDIA Corporation.
- Use somente com a sua própria conta; respeite os termos de serviço do GeForce NOW.
- O protocolo (login por device flow, CloudMatch, signaling, SDP `nvstSdp`, formato de input, mapeamento de gamepad)
  foi portado do [OpenNOW](https://github.com/OpenCloudGaming/OpenNOW) (licença MIT). Cada módulo em `src/engine`
  indica o arquivo Rust de origem. O aviso de copyright do OpenNOW (© 2025 Zortos, MIT) está em `LICENSE-OpenNOW` e deve acompanhar qualquer redistribuição.


## Design da interface

O layout da interface (sidebar compacta, topo com busca, card de jogo em destaque, capas 2:3 e barra de atalhos) foi inspirado no OpenNOW (MIT, © 2025 Zortos), https://github.com/OpenCloudGaming/OpenNOW. Apenas o desenho foi reproduzido em HTML/CSS; o código (Qt/QML/Rust), os ícones e a marca do OpenNOW não são usados.
