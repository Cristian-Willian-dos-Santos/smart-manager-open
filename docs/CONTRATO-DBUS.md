# Contrato D-Bus: script do KWin ⇄ daemon de sessão

O gerenciador de memória do Pristine precisa saber **o que o usuário está vendo** para decidir o que
congelar e o que abater por último. Quem sabe isso é o compositor. Este contrato é a ponte, e é
deliberadamente pequeno: um método, uma propriedade, um formato de texto.

```
KWin ── script (este repositório, GPL-3.0) ──► org.nextk.OomdSession.Report(s) ──► daemon de sessão
                                                                                  (sensor, sem privilégios)
```

O daemon de sessão e o daemon root que age sobre o kernel são software proprietário
(`smart-manager-core`); este repositório contém o lado aberto da ponte e a documentação para quem
quiser escrever um adaptador para outro compositor (GNOME, Hyprland, Sway…).

## Interface

| | |
|---|---|
| Barramento | sessão (`DBUS_SESSION_BUS_ADDRESS`), um daemon por usuário |
| Serviço | `org.nextk.OomdSession` |
| Objeto | `/org/nextk/OomdSession` |
| Interface | `org.nextk.OomdSession` |
| Método | `Report(s windows)` — sem valor de retorno |
| Propriedade | `Version` (`u`, somente leitura): versão do contrato, hoje `1` |

O XML de introspecção está em [`dbus/org.nextk.OomdSession.xml`](../dbus/org.nextk.OomdSession.xml).

## `Report(windows)`

Uma janela por linha, campos separados por **TAB** (`\t`), linhas separadas por `\n`:

```
<pid> TAB <estado> TAB <nome> LF
```

| Campo | Significado |
|---|---|
| `pid` | pid do processo dono da janela (inteiro > 0). Linhas com pid inválido são ignoradas. |
| `estado` | `F` janela ativa (em foco) · `V` à vista · `B` fora de vista: minimizada, em outra área de trabalho ou atividade, ou **completamente coberta** por janelas opacas |
| `nome` | identificador do app: arquivo `.desktop` sem a extensão (no Wayland, o `app_id`); na falta, a classe da janela. Sem TAB nem quebra de linha. O daemon usa o nome para respeitar a lista de apps isentos e para falar com o usuário. |

Exemplo (o segundo app está minimizado):

```
4121	F	org.kde.kate
5307	B	discord
```

### Regras

1. **O relatório é sempre o estado completo.** Janela que não aparece deixou de existir; app sem
   nenhuma janela no relatório é tratado como *sem janela* (nunca é congelado, só abatido por último).
2. **Só se declara `B` o que realmente não se vê.** Na dúvida, `V`. Dizer “à vista” para quem está
   escondido apenas perde uma economia; dizer “fora de vista” para quem o usuário está vendo
   congelaria a janela dele.
3. **Só janelas “normais” da barra de tarefas podem ser `B`.** Diálogos, utilitários e janelas que
   não aparecem na barra (overlays, drop-downs, lançadores) entram no relatório como `V`/`F` quando
   estão na tela e **não entram** quando estão escondidas, para que um app que só tem janela
   “invocável” (Yakuake, KRunner…) nunca seja congelado enquanto espera um atalho.
4. Painéis, área de trabalho, menus, dicas e notificações **não** entram no relatório e **não**
   cobrem ninguém.
5. O daemon junta as janelas por **app** (unidade `app-*.scope` no `app.slice` do usuário, lida em
   `/proc/<pid>/cgroup`): vale o estado da janela mais à vista; as outras são ignoradas. Janelas de
   processos fora do `app.slice` do próprio usuário (o painel, por exemplo) são descartadas.
6. Limites: no máximo 2048 janelas e 256 KiB por chamada (acima disso o daemon responde erro).

### Quando enviar

- a cada mudança do que se vê (janela criada/fechada/ativada/minimizada/movida/coberta, troca de área
  de trabalho ou atividade, mudança de telas), **juntando rajadas** (o script usa 150 ms) e só
  enviando se o texto **mudou**;
- **batimento:** reenviar o último estado a cada **15 s**, mesmo sem mudança. É isso que prova ao
  daemon que o script está vivo: sem nenhum relatório por 60 s (`feed_ttl_ms`) o daemon descarta o que
  sabe, desfaz a conexão com o root e o root **descongela tudo** — nenhum app fica congelado por causa
  de um script morto ou desligado;
- ao subir (o daemon pode não estar de pé ainda: tentar de novo com espera crescente, 2 s até 30 s).

### Erros

| Situação | Resposta |
|---|---|
| argumento que não é string | `org.freedesktop.DBus.Error.InvalidArgs` |
| texto maior que 256 KiB | `org.freedesktop.DBus.Error.LimitsExceeded` |
| método inexistente | `org.freedesktop.DBus.Error.UnknownMethod` |
| daemon não está no barramento | `org.freedesktop.DBus.Error.ServiceUnknown` (do próprio barramento) |

Linhas malformadas dentro de um texto válido são ignoradas, sem erro.

## Testar à mão

```sh
# gera o texto exatamente como o script do KWin o geraria, a partir de janelas descritas em JSON
echo '{"windows":[{"pid":123,"desktopFileName":"org.kde.kate"}], "active":0}' | node tests/gen-report.js

# e entrega ao daemon (precisa estar rodando)
busctl --user call org.nextk.OomdSession /org/nextk/OomdSession org.nextk.OomdSession Report s "$(printf '123\tF\torg.kde.kate\n')"
busctl --user get-property org.nextk.OomdSession /org/nextk/OomdSession org.nextk.OomdSession Version
```

## Escrevendo um adaptador para outro compositor

Basta produzir o mesmo texto e chamar `Report`. Os pontos que exigem cuidado são os da seção
*Regras*: nunca declarar `B` por conveniência e manter o batimento. A lógica de cobertura
(`kwin-script/contents/code/logic.js`: subtração de retângulos, janelas translúcidas que não cobrem,
folga para bordas) é independente do KWin e pode ser portada.
