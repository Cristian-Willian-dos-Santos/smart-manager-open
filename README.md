# smart-manager-open

O lado **aberto** (GPL-3.0) do gerenciador de memória e de apps do Pristine.

O Pristine troca o *OOM-killer* do kernel (e o `earlyoom`) por um gerenciador que protege o sistema
antes de a memória acabar: congela o que o usuário não está vendo, mantém o som, o download e a
comunicação, compacta o que está parado e, só em último caso, encerra apps — o app mais distante do
usuário primeiro, nunca o sistema. A inspiração é o iOS (“o sistema que não trava”: o sistema é
blindado e os apps cedem primeiro) e o Android (congelar o que está em segundo plano, com retomada
imediata).

Este repositório guarda **o que precisa ser aberto**: o script que roda dentro do compositor e o
contrato que ele fala. O motor (daemons de sessão e root, política de congelamento e de abate) é
software proprietário (`smart-manager-core`, privado). **Sozinho este repositório não faz nada:** o
script apenas relata janelas a um serviço D-Bus que só o daemon de sessão proprietário implementa.

```
KWin ── script (este repositório) ──► org.nextk.OomdSession.Report(s) ──► daemon de sessão ──► daemon root ──► kernel
         GPL-3.0                      contrato aberto (docs/)              proprietário         proprietário    cgroups, PSI,
                                                                                                                zram, MGLRU
```

## O que há aqui

| Caminho | O que é |
|---|---|
| `kwin-script/` | Pacote do script do KWin 6 (`nextk-oomd-detector`): `metadata.json`, `contents/ui/main.qml` (ligação com o KWin: sinais, *debounce*, D-Bus) e `contents/code/logic.js` (a decisão: quem está em primeiro plano, à vista ou fora de vista) |
| `docs/CONTRATO-DBUS.md` | O contrato entre o script e o daemon de sessão: formato do relatório, regras, batimento, erros. Serve também a quem quiser escrever um adaptador para outro compositor |
| `dbus/org.nextk.OomdSession.xml` | Interface D-Bus (introspecção) |
| `tests/` | Testes da lógica com `node --test` (sem Qt) e `gen-report.js`, que gera o relatório exatamente como o script o geraria |
| `default.nix`, `flake.nix` | Pacote Nix do script e verificação (`nix flake check`) |

## Como o script decide

O script lê o estado do KWin e entrega **o estado completo** das janelas a cada mudança (juntando
rajadas em 150 ms, só quando o texto mudou) e a cada 15 s (batimento):

- **F** — a janela ativa (se o foco foi para um painel, vale a última janela de app ativa);
- **V** — à vista, mesmo que só em parte;
- **B** — fora de vista: minimizada, em outra área de trabalho ou atividade, ou **inteiramente
  coberta** por janelas opacas. A cobertura é calculada por subtração de retângulos (a *união* de
  várias janelas pode cobrir uma), por tela, com folga para frestas de borda.

Princípios (detalhes no contrato):

1. **Na dúvida, à vista.** Dizer “à vista” para quem está escondido só perde uma economia; dizer
   “fora de vista” para quem o usuário vê congelaria a janela dele.
2. Só janelas normais da barra de tarefas podem ser `B`. Diálogos, utilitários e janelas que não
   aparecem na barra (Yakuake, KRunner…) nunca congelam o app que espera um atalho.
3. Terminais (e janelas com opacidade < 1) não cobrem ninguém: o KWin não diz se o fundo é
   translúcido. A lista é configurável (`translucentClasses` na configuração do script).
4. Se o script parar, a vida do sistema não depende dele: sem relatório por 60 s o daemon descarta o
   que sabe e o root descongela tudo.

## Estado do projeto

### Implementado
- [x] Lógica de visibilidade em JavaScript puro (cobertura por união de janelas, minimizadas, outra
      área de trabalho/atividade, *mostrar a área de trabalho*, multi-monitor, translúcidas, painel que
      rouba o foco, janelas auxiliares) — **26 testes** em Node.
- [x] Script do KWin 6 (QML): sinais do KWin e de cada janela com defesas para versões que não os têm,
      *debounce*, envio só do que mudou, batimento de 15 s, reenvio com espera crescente se o daemon
      ainda não subiu, configuração (`translucentClasses`).
- [x] Contrato D-Bus documentado e XML de introspecção.
- [x] **Teste de contrato entre linguagens**: o relatório gerado por esta lógica (Node) é entregue ao
      daemon de sessão real (Rust) no teste de ponta a ponta do `smart-manager-core` e interpretado
      corretamente, junto com `pw-dump`, root e cgroups reais.
- [x] Pacote Nix (`packages.<sistema>.kwin-script`) e `nix flake check`.
- [x] **Ligado ao `Pristine`** (fase 4, [PR #1](https://github.com/Cristian-Willian-dos-Santos/Pristine/pull/1)):
      o flake do `Pristine` usa este repositório como entrada (`smart-manager-open`, com o mesmo `nixpkgs`);
      o módulo NixOS instala o pacote e habilita o plugin por `/etc/xdg/kwinrc`. Entra em **modo sombra**: o
      daemon só registra o que congelaria, sem tocar em app nenhum.

### Em andamento
- [ ] **Exercitar o script dentro de um Plasma de verdade**, no primeiro boot do `Pristine` em modo sombra
      (inclui conferir como o KWin trata a janela de um app congelado). **← aguardando a revisão e o merge do
      [PR #1](https://github.com/Cristian-Willian-dos-Santos/Pristine/pull/1).**

### Cronograma
| Fase | Conteúdo | Situação |
|------|----------|----------|
| 3 | Script do KWin e contrato D-Bus (este repositório) | **implementada**, falta validar numa sessão Plasma real |
| 4 | Módulos NixOS no `pristine` | **em revisão** ([PR #1](https://github.com/Cristian-Willian-dos-Santos/Pristine/pull/1)) |
| 5 | Validação em sessão real: pings do KWin com apps congelados, janelas de apps em *sandbox*, múltiplos monitores | planejada |
| 6 | Adaptadores GNOME/Hyprland/Sway sobre o mesmo contrato; tela bloqueada/desligada = tudo em segundo plano | planejada |

### Limites conhecidos
- O script foi escrito contra a documentação da API do KWin 6 e a lógica é testada com objetos de
  mentira; **ainda não foi exercitado dentro de um Plasma de verdade** (o ambiente de desenvolvimento
  não tem compositor). Os sinais que uma versão do KWin não tiver são ignorados em vez de falhar.
- Janela capturada por outro app (compartilhamento de tela) pode ser considerada coberta; o
  congelador só poupa captura declarada no PipeWire.
- Apps em *sandbox* (Flatpak) cujo pid de janela não bate com o pid real: o casamento de áudio cai
  para o nome do app; o agrupamento por janela depende do pid.

## Testar

```sh
node --test tests/logic.test.js    # 26 testes da lógica e dos arquivos do pacote
nix flake check --no-build         # avalia o pacote Nix
echo '{"windows":[{"pid":123,"desktopFileName":"org.kde.kate"}],"active":0}' | node tests/gen-report.js
```

## Instalar fora do Pristine

```sh
mkdir -p ~/.local/share/kwin/scripts
cp -r kwin-script ~/.local/share/kwin/scripts/nextk-oomd-detector
kwriteconfig6 --file kwinrc --group Plugins --key nextk-oomd-detectorEnabled true
qdbus6 org.kde.KWin /KWin reconfigure
```

Sem o daemon de sessão do gerenciador, o script apenas registra no log do KWin que o serviço não
responde e tenta de novo, com espera crescente.

## Licença

GPL-3.0 (veja `LICENSE`). O daemon de sessão, o daemon root e a política de congelamento e abate são
software proprietário distribuído à parte.
