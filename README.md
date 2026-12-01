# Astronauta — protótipo 3D com terreno procedural

Protótipo jogável feito sobre o modelo que já existia no repositório
(`Astronaut-Optimized.glb`): um astronauta riggado com **90 ossos**, animado por
uma máquina de estados, caminhando por um **terreno gerado por ruído** com
colisão real, câmera em terceira pessoa e sombras.

Stack: **Three.js 0.171 + Vite 6** (o diretório não tinha engine configurada —
o modelo .glb e texturas estavam sozinhos no repositório).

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
#  · verify        → rig + clipes gerados (poses medidas nos ossos)
#  · verify:world  → terreno, física do jogador, salto e câmera
#  · verify:model  → decodifica o GLB e mede a malha deformada de verdade
```

## Controles

| Tecla | Ação |
| --- | --- |
| `W A S D` / setas | mover (relativo à câmera) |
| `Shift` | correr |
| `Espaço` | pular |
| Mouse | orbitar a câmera — clique para travar o cursor (pointer lock) |
| Scroll | zoom |
| `R` | reaparecer no centro do mapa |
| `P` | mostrar/ocultar painel de depuração |

---

## O que foi implementado

### 1. Personagem e animações

- O `.glb` é carregado com `GLTFLoader` + `DRACOLoader` (o arquivo usa
  `KHR_draco_mesh_compression`).
- `AstronautRig` **descobre os ossos automaticamente pelo nome**
  (`Hip81`, `Spine_16…38`, `L_Thigh82`, `L_Knee83`, `L_Ankle84`, `L_Arm10`,
  `L_Elbow11`, `L_Wrist12`…) e guarda a pose de repouso de cada um.
- **Este GLB não tem nenhuma animação embutida.** Por isso o
  `AnimationController` funciona em dois níveis:
  1. se o arquivo tiver clipes (`Idle`, `Walk`, `Run`, `Jump`, `Fall`, por nome),
     eles têm prioridade;
  2. senão, `proceduralClips.js` **gera AnimationClips reais** amostrando funções
     de pose — os mesmos objetos `AnimationClip` que o `AnimationMixer` toca,
     com crossfade.
- As poses são escritas em **eixos do personagem** (+X esquerda, +Y cima,
  +Z frente) e convertidas para o espaço local de cada osso pela fórmula

  ```
  L_novo = conj(P_repouso) · R · P_repouso · L_repouso
  ```

  Assim a animação não depende de como o rig foi orientado no exportador.
- Máquina de estados: `Idle → Walk → Run` (+ `Jump` / `Fall` no ar), com
  `crossFadeFrom` (0,1–0,2 s) e `timeScale` sincronizado à velocidade real
  (a passada não "patina").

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
- Câmera em terceira pessoa com órbita, zoom, amortecimento exponencial,
  colisão com o terreno (o boom encurta em vez de atravessar morros) e FOV que
  abre ao correr.

---

## Estrutura

```
index.html                  HUD + tela de carregamento
src/main.js                 bootstrap
src/core/Game.js            cena, luzes, loop, orquestração
src/core/Input.js           teclado + mouse (pointer lock / arrasto)
src/core/CameraRig.js       câmera em 3ª pessoa com colisão
src/world/noise.js          Simplex 2D + FBM (seed determinística)
src/world/Terrain.js        heightfield, malha com cores, consultas de colisão
src/world/Props.js          rochas e pinheiros instanciados
src/world/Sky.js            céu em shader
src/character/AstronautRig.js    loader + descoberta de ossos + medição da malha
src/character/pose.js            eixos do personagem + gerador de AnimationClip
src/character/proceduralClips.js Idle / Walk / Run / Jump / Fall
src/character/AnimationController.js  máquina de estados + crossfade
src/player/PlayerController.js   movimento, salto, colisão, escolha do estado
src/ui/HUD.js               painel de depuração e loading
scripts/verify-*.mjs        testes headless (sem navegador)
```

## Ajustes rápidos

| O que | Onde |
| --- | --- |
| outro mundo | `WORLD.seed` em `src/core/Game.js` |
| terreno maior/mais detalhado | `WORLD.size`, `WORLD.segments` |
| altura do personagem | `WORLD.characterHeight` |
| velocidade / salto / gravidade | `PLAYER_CONFIG` em `src/player/PlayerController.js` |
| suavidade e distância da câmera | `src/core/CameraRig.js` |
| novas animações | funções em `src/character/proceduralClips.js` |

---

## Notas sobre o modelo

O arquivo `Astronaut-Optimized.glb` é "otimizado" para web de um jeito peculiar,
e o código lida com isso automaticamente:

- **Sem clipes de animação** — daí o gerador procedural.
- **Geometria comprimida com Draco e quantizada** (`POSITION` em `SHORT`
  normalizado, `WEIGHTS_0` em `UNSIGNED_BYTE`).
- **A malha skinned está num espaço de bind diferente do esqueleto**: medida de
  forma ingênua, ela parece ter 1,62 m e ficar 68 cm acima da origem, enquanto
  os ossos vão de y≈0 a y≈2,06.

Por isso `measureSkinnedBounds()` recalcula a bounding box **da malha
deformada** (replicando a fórmula de skinning do Three.js) e o modelo é
reescalado para a altura desejada e apoiado com os pés em y = 0. Sem esse passo
o astronauta apareceria flutuando ou gigante — é o tipo de detalhe que
`verify:model` cobre.

Se você trocar o modelo por outro `.glb` (com ou sem animações), o rig e os
clipes são reconfigurados automaticamente; basta manter o arquivo na raiz e
ajustar o nome em `src/core/Game.js` se for outro.
