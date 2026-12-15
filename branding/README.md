# Identidade visual do AgentRelay

## Símbolo: Hub

Três nós (sessões, contas, PCs) convergindo num ponto laranja: muitas sessões, um controle só.

| Arquivo | Uso |
| --- | --- |
| `simbolo.svg` | Símbolo para fundo escuro, sem fundo (fonte vetorial) |
| `simbolo-claro.svg` | Símbolo para fundo claro, sem fundo |
| `simbolo-escuro.png` / `simbolo-claro.png` | Ícone 1024 px com fundo |
| `simbolo-transparente.png` | 1024 px sem fundo, para fundo escuro |
| `logo-horizontal-*.png` | Símbolo + nome, para README, site e posts |
| `logo-horizontal-*.svg` | Mesmo logo em SVG (usa a fonte Inter Display, instale antes de editar) |

Os ícones do app ficam em `app/assets/` (ícone, adaptive icon do Android com camada monocromática, splash e favicon).

## Cores

| Papel | Escuro | Claro |
| --- | --- | --- |
| Fundo | `#0B0B0C` | `#FFFFFF` |
| Texto / nós | `#EDEDEF` | `#18181B` |
| Linhas do símbolo | `#6B6B70` | `#A1A1AA` |
| Destaque (terracota) | `#E07A55` | `#D2643C` |

São as mesmas cores de `app/src/lib/theme.ts`.

## Tipografia

- Títulos e logo: **Inter Display** SemiBold/Bold
- Texto: **Inter**
- Código: **JetBrains Mono**

## Google Play (`play/`)

| Arquivo | Campo do Play Console | Tamanho |
| --- | --- | --- |
| `icone-512.png` | Ícone do app | 512 × 512 |
| `feature-graphic-1024x500.png` | Gráfico de recursos | 1024 × 500 |
| `screenshots/*.png` | Capturas de tela do telefone | 1080 × 1920 (9:16) |

As capturas usam dados de exemplo (sem contas reais) e mostram o app em pt-BR.

### Texto sugerido para a ficha

**Nome:** AgentRelay

**Descrição curta (até 80 caracteres):**
Controle seus agentes de IA de código pelo celular, em várias contas e PCs.

**Descrição completa:**

O AgentRelay leva para o celular os agentes de programação que rodam no seu computador.

• Todas as sessões num lugar só: várias contas e vários PCs na mesma lista.
• Aprove ou negue comandos e edições de onde estiver, com aviso no celular enquanto o app está aberto ou em segundo plano recente.
• Acompanhe cada passo: arquivos editados, comandos, testes e custo da sessão.
• Siga ao vivo sessões abertas no terminal ou no app de desktop e assuma quando quiser.
• Mande novas tarefas para qualquer projeto do PC.
• Pareamento por QR code e acesso remoto seguro pelo Tailscale, sem abrir portas.
• Tema escuro e claro.

Requer o bridge do AgentRelay instalado no computador (`npm i -g @hadagalberto.junior/agentrelay`). Código aberto: github.com/hadagalberto/AgentRelay

O AgentRelay é um projeto independente e não é afiliado à Anthropic nem a outros fornecedores de IA.
