# Pirate Token Claim All

![Pirate Token Claim All Banner](./assets/banner.jpg)

Extensão **100% local** para Google Chrome e Microsoft Edge (Manifest V3) com interface **neo-brutalista** para resgatar automaticamente todos os itens elegíveis (`0 V-Bucks`) da Loja do Fortnite (`https://www.fortnite.com/item-shop`) enquanto o **Token Pirata** (*Pirate Shop Access Token*) estiver ativo.

---

## Recursos

- **Resgate em lote com 1 clique:** lê os dados oficiais da loja (`/item-shop.data`) e envia o mesmo `POST /item-shop/purchase.data` do botão de confirmação da página.
- **Pacotões primeiro:** resgata *bundles* antes dos itens avulsos e recarrega a loja em seguida para evitar processar itens já liberados pelo pacote.
- **Trava tripla contra gasto de V-Bucks:**
  1. Filtra apenas ofertas com `pricing.finalPrice === 0` e `currencyType === 'MtxCurrency'` que ainda não estão marcadas como `owned`.
  2. Fixa `expectedTotalPrice: '0'` em toda requisição de resgate.
  3. Verifica o saldo da carteira de V-Bucks (`/item-shop/resources/get-profile.data`) antes, durante e depois da execução — aborta imediatamente se o saldo diminuir.
- **Modo Simulação (Dry Run):** ativado por padrão para testar a varredura e o log sem enviar nenhum `POST` real.
- **UI Neo-Brutalista:** paleta `#f2ede1` / `#14120f` (claro/escuro automático), bordas sólidas de `2px`, sombras offset, acentos `#ccff00` / `#ff4d8d` / `#7bb0ff` e fonte `Space Grotesk` local.
- **Privacidade total:** sem servidores externos, sem telemetria e sem leitura de `document.cookie` ou `localStorage` — apenas permissão `storage` e acesso restrito a `https://www.fortnite.com/*`.

---

## Instalação (Modo Desenvolvedor)

1. Clone ou baixe este repositório:
   ```bash
   git clone https://github.com/bernardomcma/fortnite-pirate-claimer.git
   ```
2. Abra `chrome://extensions` (ou `edge://extensions`).
3. Ative o **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `fortnite-pirate-claimer`.

---

## Como usar

1. Acesse [fortnite.com/item-shop](https://www.fortnite.com/item-shop) e faça login na sua conta Epic Games.
2. Abra o popup da extensão (ou use o HUD flutuante no canto inferior direito da loja).
3. Rode primeiro com o **Modo Simulação (Dry Run)** marcado para conferir quantos itens grátis foram detectados.
4. Desmarque o **Modo Simulação** e clique em **Resgatar Tudo**.

---

## Estrutura do projeto

```text
fortnite-pirate-claimer/
├── assets/
│   ├── banner.png
│   ├── theme.css
│   ├── fonts/
│   └── icons/
├── bridge.js       # Ponte isolada entre popup e MAIN world
├── content.js      # Leitura .data, trava de V-Bucks, pool de resgate e HUD
├── overlay.css     # Estilo neo-brutalista do HUD na página
├── popup.html      # Interface do popup
├── popup.css       # Estilos do popup
├── popup.js        # Controle e polling do popup
├── manifest.json   # Manifest V3
└── LICENSE         # MIT
```

---

## Aviso

Este projeto é independente e não é afiliado à Epic Games. O uso de automação na loja pode contrariar os Termos de Serviço da Epic Games — use por sua conta e risco e sempre teste primeiro no **Modo Simulação**.
