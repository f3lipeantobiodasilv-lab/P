# Astronauta · Terreno Procedural (Three.js)

Cena 3D funcional com o personagem `astronaut.zip` (Git LFS) caminhando sobre um
terreno procedural com relevo, água, rochas e pinheiros — animações trocadas com
`AnimationMixer`, câmera em terceira pessoa e altura do solo calculável.

```
WASD / setas  mover (relativo à câmera)      Shift  correr
Espaço        pular                          Q / E  girar a câmera
Arrastar      girar a câmera                 Scroll  zoom
1–9, 0        pré-visualizar o N-ésimo clipe do modelo
```

## Como rodar

```bash
# 1) Trazer o objeto real do Git LFS (astronaut.zip chega como ponteiro de 133 B)
git lfs install
git lfs pull                      # baixa os ~70 MB

# 2) Instalar e rodar (o passo `predev` extrai o zip e gera o manifesto)
npm install
npm run dev                       # http://localhost:5173
npm test                          # teste de sanidade (terreno, classificação, player)
npm run build                     # build de produção em dist/
```

> Se `astronaut.zip` ainda for só o ponteiro do LFS, a cena **não quebra**: ela
> usa um personagem substituto procedural e mostra no HUD o motivo e o comando
> para corrigir.

**Já tenho o zip do modelo na minha máquina?** Copie-o para a **raiz do repositório**
sobrescrevendo o ponteiro (`P/astronaut.zip`, ao lado do `package.json`) e rode
`npm run dev`. Ou aponte qualquer outro caminho sem mexer no repositório:

```bash
ASTRONAUT_ZIP=~/Downloads/astronaut.zip npm run dev      # Windows (PowerShell): $env:ASTRONAUT_ZIP="C:\Downloads\astronaut.zip"; npm run dev
```

## Inspeção do repositório

| Item | Resultado |
| --- | --- |
| Engine/framework | Nenhum no repositório original — só `.gitattributes` (`*.zip filter=lfs`) e `astronaut.zip`. A cena foi construída em **Three.js + Vite** (o `AnimationMixer` citado no enunciado é do Three.js). |
| Modelo 3D | `astronaut.zip` → objeto LFS de 70,6 MB (`sha256:502b51dd…`). O script `scripts/prepare-model.mjs` extrai para `public/models/astronaut/` e escolhe o melhor arquivo (`scene.gltf` > `*.gltf` > `*.glb` > `*.fbx`). |
| Animações | Listadas automaticamente: no `manifest.json` (glTF/GLB, em tempo de preparação) e no HUD (qualquer formato, em tempo de execução). Os clipes são classificados por heurística de nome — ver [Controlador de animações](#controlador-de-animações). |

## Arquitetura

```
index.html                  HUD (painel do modelo, mapeamento, controles, stats, loading)
src/
  main.js                   bootstrap: renderer, terreno, ambiente, player, loop
  config.js                 todos os parâmetros ajustáveis (mundo, player, câmera, cores)
  noise.js                  ruído simplex 2D com semente + fBm (sem dependências)
  utils.js                  clamp, lerp, smoothstep, damp, dampAngle
  terrain.js                createHeightField · createTerrainColoring · ProceduralTerrain
  environment.js            céu (shader gradiente + sol), névoa, luzes com sombra, água
  props.js                  pedras e pinheiros (InstancedMesh) espalhados pelo relevo
  input.js                  teclado (WASD/setas, Shift, Espaço, Q/E, dígitos)
  camera.js                 FollowCamera orbital com colisão contra o terreno
  player.js                 movimento, gravidade/pulo, máquina de estados de animação
  animator.js               classificação de clipes por nome + Animator (crossfade)
  model-loader.js           glTF/GLB/FBX (Draco/meshopt) + normalização + ModelRig
  placeholder.js            personagem substituto procedural (mesmo contrato do ModelRig)
  hud.js                    atualização do DOM
scripts/
  prepare-model.mjs         extrai astronaut.zip → public/models/astronaut/ + manifest.json
  self-test.mjs             `npm test`: terreno, classificação, Animator, simulação do Player
```

### Terreno procedural (`src/terrain.js`)

- **Heightmap**: fBm de ruído simplex (5 oitavas) + colinas largas + micro-relevo,
  com um planalto plano no centro (spawn). 320 × 320 m, células de 1 m, ~103 mil vértices.
- **Material**: `MeshStandardMaterial` com **cores por vértice** (areia → grama → rocha
  em encostas → neve no alto, com ruído de variação). Recebe e projeta sombras.
- **Colisão / altura**: `terrain.getHeight(x, z)` interpola por coordenadas
  baricêntricas **nos mesmos triângulos que são renderizados** — a altura usada para
  posicionar o personagem é exatamente a superfície visível (validado em `npm test`).
  `getNormal(x, z)` devolve a inclinação.

### Personagem (`src/player.js`)

- Posição Y = `terrain.getHeight()` nos pés a cada frame; ao descer encostas o
  personagem é "colado" ao solo (`groundSnap`) para não flutuar; cair de uma borda
  entra em queda livre com gravidade.
- Movimento relativo ao yaw da câmera, aceleração exponencial suave, rotação suavizada
  pelo caminho angular mais curto, pulo com *buffer* e *coyote time*.
- Estados: `idle` → `walk` / `run` → `jump` → `fall` → `land`. A velocidade do clipe de
  locomoção é sincronizada com a velocidade real (`timeScale`).

### Controlador de animações (`src/animator.js`)

Os nomes dos clipes variam por fonte (Mixamo, Sketchfab, Blender, FBX/glTF), então o
`Animator` **classifica cada clipe pelo nome** (minúsculas, sem acentos, substring):
palavras-chave por estado (`idle/stand/parado…`, `walk/andar/caminh…`, `run/corr…`,
`jump/pul/salt…`, `fall/cair/queda`, `land/aterriss/pouso`), penaliza termos
conflitantes (`walk` × `run`, `jump` × `land`, `back/reverse`) e escolhe o melhor por
estado. Fallbacks: `run ↔ walk`, `jump ↔ fall`; se nada parece *idle*, o primeiro clipe
é usado. `jump` e `land` tocam uma vez (`LoopOnce` + `clampWhenFinished`); os demais em
loop. Transições com `fadeIn/fadeOut` (0,22 s).

Se o modelo olhar para outro eixo que não +Z, ajuste `player.yawOffset` em `src/config.js`.

### Modelo (`src/model-loader.js`)

Carrega glTF/GLB (com Draco e meshopt) ou FBX, escala para `player.targetHeight`
(1,8 m — resolve modelos em centímetros, ex. Mixamo), centra em X/Z, põe os **pés em
y = 0**, ativa sombras e desliga *frustum culling* em `SkinnedMesh`.

## Ajustes rápidos (`src/config.js`)

| Chave | Efeito |
| --- | --- |
| `world.seed` | outro mundo (relevo, cores e adereços são determinísticos) |
| `world.noise.amplitude`, `scale` | altura e frequência do relevo |
| `world.waterLevel`, `snowLine` | nível do mar e linha da neve |
| `player.walkSpeed`, `runSpeed`, `jumpSpeed`, `gravity` | física do personagem |
| `player.targetHeight`, `yawOffset` | normalização do modelo |
| `camera.distance`, `pitch`, `smooth` | enquadramento |
| `animation.fade` | duração do crossfade |

## Notas

- `public/models/` e `public/draco/` são gerados por `scripts/prepare-model.mjs` e
  estão no `.gitignore` — o zip continua sendo a fonte versionada (via LFS).
- O decodificador Draco é copiado do pacote `three` para `public/draco/`, sem CDN.
