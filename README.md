# Astronauta — protótipo 3D com terreno procedural

Protótipo jogável sobre o astronauta riggado do repositório
(`public/models/astronaut.glb`, **90 ossos** e **4 clipes de animação
embutidos**), controlado por uma máquina de estados que troca de clipe com
crossfade, caminhando por um **terreno gerado por ruído** com colisão real,
**câmera em primeira pessoa dentro do capacete** e sombras.

A física e a animação mudam com o **planeta** (tecla `G`): gravidade, peso,
altura do salto e até o ritmo da passada saem de uma tabela em
`src/world/planets.js`.

Stack: **Three.js 0.171 + Vite 6** (o diretório não tinha engine configurada).

Modelo: *Astronaut* por **Javi_DaviYT** (Sketchfab), licença **CC BY 4.0** —
crédito obrigatório ao usar/redistribuir.

---

## Como rodar

```bash
npm install      # instala three/vite e copia o decoder Draco para public/draco
npm run dev      # http://localhost:5173
```

Build de produção:

```bash
npm run build && npm run preview
```

Verificações automáticas (rodam sem navegador):

```bash
npm run verify:all
#  · verify        → rig + clipes procedurais de fallback (poses medidas nos ossos)
#  · verify:world  → terreno, salto por planeta, física e câmera (1ª e 3ª pessoa)
#  · verify:model  → decodifica o GLB, lê os 4 clipes e mede a malha deformada
#  · verify:contract → confere que todo método que o Game chama existe mesmo
#                      (evita o clássico "is not a function" só no navegador)
```

## Controles

| Tecla | Ação |
| --- | --- |
| `W A S D` / setas | mover (relativo à câmera) |
| `Shift` | correr |
| `Espaço` | pular (a altura depende do planeta) |
| Mouse | olhar — clique no cenário para travar o cursor (pointer lock) |
| `V` | alternar 1ª pessoa (padrão, dentro do capacete) / 3ª pessoa |
| `G` | trocar de planeta (Terra → Lua → Marte → Júpiter → Titã) |
| Scroll | zoom da câmera (só na 3ª pessoa) |
| `E` | acenar (toca o clipe `wave`, só parado no chão) |
| `R` | reaparecer no centro do mapa |
| `P` | mostrar/ocultar painel de depuração |

---

## O que foi implementado

### 1. Personagem e animações

- O `.glb` é carregado com `GLTFLoader` + `DRACOLoader` (o arquivo usa
  `KHR_draco_mesh_compression`) e traz **4 clipes**: `idle`, `moon_walk`,
  `floating` e `wave`, com 270 canais cada (as 90 juntas com translação,
  rotação e escala).
- `AstronautRig` **descobre os ossos automaticamente pelo nome**
  (`Hip81`, `Spine_16…38`, `L_Thigh82`, `L_Knee83`, `L_Ankle84`, `L_Arm10`,
  `L_Elbow11`, `L_Wrist12`…), guarda a pose de repouso e mede a malha.
- O `AnimationController` liga estados a clipes do arquivo:

  | Estado | Clipe | Observação |
  | --- | --- | --- |
  | `Idle` | `idle` | 8,6 s de respiração/balanço |
  | `Walk` | `moon_walk` | 4,6 s, passada curta de baixa gravidade |
  | `Run` | `moon_walk` | mesmo clipe, acelerado (`refSpeed` 3,6 m/s) |
  | `Jump` | `floating` recortado (0,1–1,9 s) + pernas geradas | ver "Salto composto" abaixo |
  | `Fall` | `floating` recortado (1,9–4,4 s) | no ar, em loop |
  | `Wave` | `wave` | extra, disparado com `E` |

  Se um clipe não existir (outro modelo), o estado cai para o clipe
  **procedural** equivalente gerado em `proceduralClips.js` — o jogo funciona
  com ou sem animações no arquivo.
### Salto composto: mocap no corpo, pernas geradas

O arquivo não tem clipe de salto; o mais próximo é `floating`, uma captura de
movimento real de corpo flutuando/caindo. Usá-lo inteiro na decolagem fazia o
astronauta parecer *pendurado* (pernas soltas, sem impulso). `withJumpLegs()`
resolve isso trocando só o necessário:

- **mantém byte a byte** as trilhas do mocap: quadril, coluna, braços, cabeça,
  tornozelos, dedos (266 das 270 trilhas do recorte);
- **substitui apenas as rotações de fêmur e tíbia** (4 trilhas) por uma curva
  gerada: impulso estendido → recolhimento com pico em 40 % do clipe →
  extensão → absorção de pouso. A flexão de joelho vai a **72°**, contra 16° do
  mocap puro de queda.

`npm run verify:model` compara trilha por trilha: o corpo tem de ser idêntico ao
mocap e só as 4 trilhas de perna podem ter mudado.

> Nenhuma animação do **Mixamo** foi usada (restrição do projeto). O mocap aqui
> é o que acompanha o GLB do astronauta (autor Skdiafb, licença CC-BY).

### Cache de módulos (por que "o código novo não aparece")

Duas travas, depois do episódio de uma aba rodando `Game.js` antigo (teclas
`V`/`G` mortas e `Planeta —` no painel, mesmo com o servidor entregando o código
certo):

- `vite.config.js` manda `Cache-Control: no-store` em *dev* e *preview*;
- o HUD mostra uma linha **Build** com data/hora em que o servidor subiu
  (`__BUILD_STAMP__`, injetado pelo Vite).

Se a data do Build não mudar depois de um deploy, a aba está em cache:
`Ctrl+Shift+R`.

- **O `floating` não é um salto**: nele o corpo fica ~0,5 m acima do chão (o
  astronauta "levita", o que serve para jato/EVA). Para virar pulo, o clipe é
  recortado e o Game compensa essa elevação em `model.position.y`
  (`anim.bodyOffset`), então quem manda na altura é a física. A medida é feita
  nos ossos dos pés (tornozelo + dedo) na inicialização.
- O ritmo é ajustado pela gravidade (`setGait`): na Lua a passada toca mais
  devagar (0,72×) e o ar em câmera lenta (0,60×); na Terra fica 1×.
- As poses procedurais são escritas em **eixos do personagem** (+X esquerda,
  +Y cima, +Z frente) e convertidas para o espaço local de cada osso pela
  fórmula

  ```
  L_novo = conj(P_repouso) · R · P_repouso · L_repouso
  ```

  Assim a animação não depende de como o rig foi orientado no exportador.
- Máquina de estados: `Idle → Walk → Run` (+ `Jump` / `Fall` no ar), com
  `crossFadeFrom` (0,1–0,2 s) e `timeScale` sincronizado à velocidade real
  (a passada não "patina", dentro dos limites do clipe: 0,6×–1,5×).

### 1.1 Gravidade, planetas e peso

`src/world/planets.js` guarda a tabela e deriva a física de três dados:

```
peso    = massa × gravidade          (N)
v0      = impulso das pernas / massa (m/s)   ← o mesmo em todo lugar
altura  = v0² / (2 × gravidade)      (m)
tempo no ar = 2 × v0 / gravidade     (s)
```

| Planeta | g (m/s²) | peso | salto | no ar | passada |
| --- | --- | --- | --- | --- | --- |
| Titã | 1,35 | 176 N | 3,00 m (teto) | 3,8 s | 1,64× |
| Lua | 1,62 | 211 N | 2,70 m | 3,3 s | 1,57× |
| Marte | 3,72 | 484 N | 1,18 m | 1,4 s | 1,27× |
| Terra | 9,81 | 1275 N | 0,45 m | 0,5 s | 1,00× |
| Júpiter | 24,79 | 3223 N | 0,18 m | 0,2 s | 1,00× |

O astronauta tem massa de 130 kg e as pernas entregam sempre o mesmo impulso
(430 N·s) — por isso o peso da Terra come o salto e a Lua o multiplica. A
gravidade usada no jogo é a do planeta × 1,25 (`GRAVITY_FEEL`), só para o
ritmo não ficar arrastado. Em gravidade baixa o atrito do chão cai (ele
escorrega ao frear) e a passada fica mais longa e lenta.

### 2. Terreno procedural

- `SimplexNoise2D` próprio (sem dependências) + FBM em 4 camadas: colinas
  amplas, colinas médias, cristas e detalhes finos, com vales rebaixados e uma
  área achatada no spawn.
- **A mesma grade de alturas** gera a malha e responde às consultas de física
  (`heightAt`), então o personagem não atravessa o chão nem flutua.
- Cor por vértice combinando altura + inclinação: grama nos vales, terra nas
  baixadas, rocha nas encostas e neve nos picos.
- Iluminação: `DirectionalLight` com shadow map 2048² (câmera de sombra segue o
  jogador), `HemisphereLight`, céu em shader com halo do sol, neblina e
  tone mapping ACES.
- Cenário: pedras e pinheiros em `InstancedMesh` (1 draw call cada), evitando
  encostas e a clareira do spawn.

### 3. Jogador e câmera

- Aceleração/desaceleração no chão e no ar, salto com gravidade, *coyote time*
  (0,12 s) e *jump buffer* (0,16 s).
- Encostas acima de ~63° (ou degraus > 45 cm) funcionam como parede — e o
  personagem **escorrega** pela encosta em vez de travar.
- **Câmera em 1ª pessoa** (padrão): fica exatamente no osso da cabeça, com a
  viseira escondida, *head bob* ao andar, mergulho ao pousar e o corpo travado
  na direção do olhar. Nunca atravessa o terreno.
- **3ª pessoa** (`V`): órbita, zoom, amortecimento exponencial, colisão com o
  terreno (o boom encurta em vez de atravessar morros) e FOV que abre ao correr.

---

## Estrutura

```
index.html                  HUD + tela de carregamento
src/main.js                 bootstrap
src/core/Game.js            cena, luzes, loop, orquestração
src/core/Input.js           teclado + mouse (pointer lock / arrasto)
src/core/CameraRig.js       câmera em 1ª pessoa (cabeça) e 3ª pessoa
src/world/planets.js        planetas: gravidade, peso, salto e ritmo da passada
src/world/noise.js          Simplex 2D + FBM (seed determinística)
src/world/Terrain.js        heightfield, malha com cores, consultas de colisão
src/world/Props.js          rochas e pinheiros instanciados
src/world/Sky.js            céu em shader
src/character/AstronautRig.js    loader + descoberta de ossos + medição da malha
src/character/pose.js            eixos do personagem + gerador de AnimationClip
public/models/astronaut.glb       modelo Draco + WebP, com os 4 clipes (2,1 MB)
src/character/proceduralClips.js Idle / Walk / Run / Jump / Fall (fallback)
src/character/AnimationController.js  máquina de estados + crossfade
src/player/PlayerController.js   movimento, salto, colisão, escolha do estado
src/ui/HUD.js               painel de depuração e loading
scripts/verify-*.mjs        testes headless (sem navegador)
scripts/copy-draco.mjs      copia o decoder Draco para public/draco
```

## Ajustes rápidos

| O que | Onde |
| --- | --- |
| outro mundo | `WORLD.seed` em `src/core/Game.js` |
| terreno maior/mais detalhado | `WORLD.size`, `WORLD.segments` |
| altura do personagem | `WORLD.characterHeight` |
| velocidade base / atrito / coyote time | `PLAYER_CONFIG` em `src/player/PlayerController.js` |
| gravidade, peso e salto | `PLANETS`, `ASTRONAUT` e `GRAVITY_FEEL` em `src/world/planets.js` |
| suavidade, distância e FOV da câmera | `src/core/CameraRig.js` |
| ponto dos olhos dentro do capacete | `eyeOffset` em `src/core/CameraRig.js` |
| trocar clipe de um estado | `STATE_DEFINITIONS` em `src/character/AnimationController.js` |
| novas animações procedurais | funções em `src/character/proceduralClips.js` |
| nome/velocidade da passada | `refSpeed` de `Walk`/`Run` no `AnimationController` |

---

## Notas sobre o modelo

O arquivo em `public/models/astronaut.glb` veio do Sketchfab e passou por um
pipeline de conversão/otimização (documentado em
`scripts/import-model.workflow.yml`):

1. **spec-gloss → metallic/roughness** (`gltf-transform metalrough`): o export
   original usava `KHR_materials_pbrSpecularGlossiness`, que o Three.js ignora.
   Sem converter, o traje ficava branco-plástico e a viseira preta.
2. **otimização** (`gltf-transform optimize`): Draco na geometria e texturas
   em WebP 1024². O arquivo caiu de **44,5 MB para 2,1 MB** sem perder as 4
   animações (58 mil triângulos, 10 texturas).
3. **escala e pés**: medidos a partir da malha deformada — e agora na **pose
   do clipe de referência (idle)**, não na bind pose, porque é a pose animada
   que o jogador vê. A bind pose fica ~0,5 m acima do chão que a animação usa.
   Sem esse cuidado o astronauta afundaria no terreno assim que o clipe
   começasse a tocar.

Detalhes do rig que o código aceita automaticamente: nomes com sufixo de índice
(`Hip.81` → `Hip81` depois da sanitização do Three.js), raiz com escala 0,01,
90 juntas, uma skin por malha e três materiais (dois com albedo+normal+AO e a
placa escura da viseira sem textura, que é tratada como vidro escuro
reflexivo).

Se você trocar o modelo por outro `.glb`, mantenha o arquivo em
`public/models/` e ajuste `ASTRONAUT_URL` em `src/core/Game.js`; rig, escala e
mapeamento de clipes se reajustam sozinhos.
