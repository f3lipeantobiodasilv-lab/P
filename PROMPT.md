# Prompt de transferência — protótipo 3D "astronauta sobre terreno procedural"

> Copie tudo abaixo da linha para o outro agente. Está escrito como instrução
> para ele, não como resumo para você.

---

## Papel

Você é o desenvolvedor responsável por um protótipo de jogo 3D em Three.js que já
está em estado avançado. **Não comece de zero e não reescreva arquivos inteiros
antes de rodar as verificações.** O projeto tem 3.500 linhas de código modular e
164 checagens automáticas; seu trabalho é entender o que existe, reproduzir os
problemas do usuário e corrigi-los cirurgicamente.

Responda **sempre em português do Brasil**, e **primeiro** o que foi perguntado,
depois o contexto.

## Onde está o código

- Repositório: `f3lipeantobiodasilv-lab/P` (público), branch de trabalho
  **`arena/b36114b4-p`** (base: `main` em `65687ac`).
- Último commit: `da83fba` — "README: salto composto (mocap + pernas geradas) e a
  trava de cache". **Comece exatamente daqui.**
- Stack: Three.js `0.171.0` + Vite `6.0.7`, JavaScript puro (ESM), sem TypeScript,
  sem framework de UI, sem bundler alternativo.
- O usuário **não consegue subir zip no chat**; arquivos grandes vão por commit
  nesta branch. Não use `gh release download` (o sandbox não alcança
  `release-assets.githubusercontent.com`).

```bash
npm install
npm run verify:all      # 28 + 31 + 56 + 49 = 164 checagens, tudo verde hoje
npm run dev             # 0.0.0.0:5173 (o preview do Arena faz proxy)
npm run build           # dist/ com carimbo de build
```

## Regras invioláveis (o usuário já deixou isso explícito)

1. **Nada de Mixamo.** Nenhuma animação, rig ou retarget do Mixamo. Restrição de
   licença/fonte, dita pelo usuário mais de uma vez. Se você propuser mocap, cite
   a fonte e a licença.
2. **A física vive no código, por planeta**: gravidade, impulso de salto e peso
   (`src/world/planets.js`). Nada de valor mágico espalhado.
3. **Na Terra o salto tem de ser visivelmente baixo** (referência: 0,45 m para um
   astronauta de 130 kg com 1,78 m de altura).
4. Código limpo, modular e **bem comentado** (o usuário lê o código).
5. Não prometa nada que você não verifique. Não há Chromium/Playwright no
   sandbox: **você não consegue tirar screenshot nem testar teclado de verdade.**
   Verificação é matemática em Node (`scripts/verify-*.mjs`).

## Mapa dos arquivos

```
src/main.js                     bootstrap + tela de erro (sugere Ctrl+Shift+R)
src/core/Game.js                loop, teclas, troca de planeta, câmera, HUD
src/core/Input.js               teclado/ponteiro/scroll
src/core/CameraRig.js           1ª pessoa (na cabeça) e 3ª pessoa, toggle()
src/player/PlayerController.js  física do personagem no terreno
src/character/AstronautRig.js   descobre ossos por nome, guarda pose de repouso
src/character/AnimationController.js  máquina de estados + withJumpLegs()
src/character/pose.js           DSL de pose + buildProceduralClip()
src/character/proceduralClips.js  clipes gerados (Idle/Walk/Run/Jump/Fall)
src/world/planets.js            ASTRONAUT, PLANETS, gravityProfile()
src/world/Terrain.js, noise.js  terreno Simplex, cores por altura
src/world/Sky.js, Props.js      céu e pedras
src/ui/HUD.js                   painel de depuração, loader, crosshair
scripts/verify-*.mjs            4 suítes de verificação (Node puro)
```

## O que já está pronto (não refaça)

- Modelo `public/models/astronaut.glb` (Skdiafb, CC-BY) carregado com
  GLTFLoader + DRACOLoader; 94 nós, skin de 90 juntas, escala 0,83× → 1,78 m.
  Clipes: `idle` 8,63 s, `moon_walk` 4,63 s, `floating` 6,97 s, `wave` 1,97 s.
- Mapeamento de estados: `idle→Idle`, `moon_walk→Walk` e `Run` (acelerado),
  `floating→Jump` (recorte 0,1–1,9 s) e `Fall` (recorte 1,9–4,4 s), `wave→Wave`.
- Máquina de estados com crossfade, `clip.clone()` por estado (o mixer cacheia
  action por clipe — estados que dividem clipe precisam de clone), cadência da
  passada ajustada pela gravidade (`setGait`).
- Compensação de altura do `floating` (`anim.bodyOffset`): o clipe deixa o corpo
  ~0,8 m acima do chão; o Game subtrai isso para quem mandar no salto ser a
  física.
- **Salto composto** (`withJumpLegs()` em `AnimationController.js`): mantém as
  trilhas do mocap (quadril, coluna, braços, cabeça, tornozelos) e substitui só
  as 4 rotações de fêmur/tíbia por uma curva de impulso → recolhimento (pico em
  40 % do clipe) → extensão → absorção de pouso. Joelho vai a 72°, contra 16° do
  mocap puro. `verify:model` compara trilha por trilha (266/270 idênticas).
- Terra é o planeta inicial; `G` cicla Terra → Lua → Marte → Júpiter → Titã.
- `Cache-Control: no-store` em dev e preview + linha **Build** no HUD com a
  data/hora em que o servidor subiu.

### Tabela de física (medida, não estimada)

| Planeta | g (m/s²) | peso (N) | salto (m) | ar (s) | strideScale |
|---|---|---|---|---|---|
| Titã | 1,35 | 176 | 3,00 (teto) | 3,77 | 1,64 |
| Lua | 1,62 | 211 | 2,70 | 3,27 | 1,57 |
| Marte | 3,72 | 484 | 1,18 | 1,42 | 1,27 |
| Terra | 9,81 | 1.275 | 0,45 | 0,54 | 1,00 |
| Júpiter | 24,79 | 3.223 | 0,18 | 0,21 | 1,00 |

`ASTRONAUT` = 130 kg, impulso 430 N·s, `DEFAULT_PLANET='earth'`,
`GRAVITY_FEEL` ×1,25 aplicado por cima da gravidade real.

## Problemas abertos (é aqui que você atua)

O usuário reportou, na última rodada, quatro coisas. Três foram atacadas; **uma
delas pode não estar realmente resolvida**, e essa é a sua prioridade:

1. **`V` (1ª/3ª pessoa) e `G` (trocar planeta) "não funcionam", e o HUD fica em
   `Planeta —`.** Diagnóstico feito: a aba do usuário rodava módulos antigos
   (`Cache-Control: no-cache` + ETag não bastavam, o proxy servia JS velho). O
   HUD mostrando `—` é a assinatura do `Game.js` antigo. Foi adicionado
   `no-store` e o carimbo de build, e `verify:contract` passou a checar
   `'KeyV'`, `'KeyG'`, `cameraRig.toggle()`, `_switchPlanet()`, campo de planeta,
   linha de build e os 5 planetas. **Confirme do zero**: reinicie o dev server,
   peça ao usuário um `Ctrl+Shift+R` e confira se a linha **Build** muda de
   horário. Se, com o build certo, as teclas ainda falharem, aí sim investigue o
   fluxo de eventos (foco dentro do iframe do preview, `pointerlock`,
   `preventDefault`, ordem dos `case` no switch de teclas).
2. **Animação de pulo "floating" no lugar de mocap realista, sem Mixamo.** Hoje
   é mocap do próprio GLB no corpo + pernas geradas. Se você tiver uma fonte
   mocap **licenciada e alcançável** (BVH/GLB) de salto, faça o retarget para
   este rig e descreva o processo. Se não tiver, diga isso claramente em vez de
   inventar.
3. **Salto alto demais na Terra.** Endereçado mudando o planeta inicial para a
   Terra. Se ainda parecer alto, mexa em `ASTRONAUT.jumpImpulse` e em
   `GRAVITY_FEEL`, com números.
4. **Troca de planeta não refletia no HUD.** Mesma causa do item 1.

## Armadilhas já pagas (não repita)

- `readAccessor` sem `bufferView` quebrava; ler componente a componente + tratar
  `sparse`.
- Medir a bind pose dá pés/altura errados: medir bounds de clipe em movimento.
- `mixer.clipAction()` cacheia por clipe: um clipe por estado (`clip.clone()`).
- Ações nascem com peso 0: medir sem `setEffectiveWeight(1)` lê a bind pose.
- 1ª pessoa com dupla suavização afastava a câmera 0,60 m do olho. Não
  reintroduza lerp de posição no modo primeira pessoa.
- Júpiter (salto 0,18 m) não passa em tolerância relativa de 12 %: use tolerância
  absoluta ≥ 0,04 m.
- Regex de propriedade em `verify-contract.mjs` já consumiu o último caractere de
  um nome de método (pegou `setGai`). Separe "chamada" pelo parêntese seguinte.
- Patch por `python3` com âncora ambígua já duplicou um método; edite com âncoras
  únicas e rode `npm run verify:all` depois de cada edição.
- Comparar contagem de trilhas entre recortes diferentes do mesmo clipe engana:
  `trimClip` descarta trilhas cujas chaves caem fora da janela.

## Definição de pronto

Para qualquer mudança que você fizer:

```bash
npm run verify:all      # as 4 suítes verdes (hoje: 28/31/56/49)
npm run build           # build limpo, sem warning novo
git add -A && git commit -m "<mensagem em português>" && git push origin HEAD:arena/b36114b4-p
```

E na resposta ao usuário: **o que mudou, com números medidos**, o que você
verificou (e como), e o que ficou em aberto. Se algo só pode ser confirmado no
navegador do usuário, diga exatamente o que ele deve olhar (ex.: "a linha *Build*
no painel de depuração deve mostrar o horário de agora").
