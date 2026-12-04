// SPDX-License-Identifier: GPL-3.0-or-later
//
// Testes da logica do script do KWin (kwin-script/contents/code/logic.js) com `node --test`.
// O arquivo e carregado como o QML o carrega, so que fora do Qt: a primeira linha (`.pragma library`)
// e uma diretiva do QML e sai antes de executar. As janelas do KWin sao objetos de mentira com os
// MESMOS nomes de propriedade da documentacao do KWin 6 (api.kde.org/qml-org-kde-kwin-window.html).

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "kwin-script");
const LOGIC_SRC = fs.readFileSync(path.join(ROOT, "contents", "code", "logic.js"), "utf8");

const { loadLogic } = require("./support/load-logic.js");
const L = loadLogic();

// ------------------------------------------------------------ janelas de mentira

const D1 = { id: "desktop-1" };
const D2 = { id: "desktop-2" };
const SCREEN = { geometry: { x: 0, y: 0, width: 1920, height: 1080 } };

function win(over) {
    return Object.assign(
        {
            pid: 100,
            normalWindow: true,
            skipTaskbar: false,
            dialog: false,
            utility: false,
            toolbar: false,
            minimized: false,
            hidden: false,
            deleted: false,
            onAllDesktops: false,
            desktops: [D1],
            activities: [],
            opacity: 1,
            fullScreen: false,
            desktopFileName: "org.example.app",
            resourceClass: "example",
            resourceName: "example",
            caption: "Titulo",
            frameGeometry: { x: 100, y: 100, width: 800, height: 600 },
        },
        over
    );
}

/** Workspace de mentira; `order` vai de baixo para cima, como `stackingOrder`. */
function ws(order, over) {
    return Object.assign(
        {
            stackingOrder: order,
            activeWindow: null,
            currentDesktop: D1,
            currentActivity: "act-1",
            screens: [SCREEN],
            virtualScreenGeometry: SCREEN.geometry,
            showingDesktop: false,
        },
        over
    );
}

function run(order, over, cfg) {
    const state = L.createState();
    const w = ws(order, over);
    return L.snapshot(w, cfg, state);
}

const states = (snap) => snap.lines.map((l) => l.pid + ":" + l.state);
const MAXIMIZED = { x: 0, y: 0, width: 1920, height: 1080 };

// ------------------------------------------------------------ geometria

test("subtract conserva a area: o que sobra mais o que foi cortado e o todo", () => {
    const r = { x: 0, y: 0, w: 100, h: 100 };
    const cuts = [
        { x: 20, y: 20, w: 30, h: 30 },   // no meio
        { x: -50, y: -50, w: 100, h: 100 }, // canto
        { x: 0, y: 0, w: 100, h: 100 },   // tudo
        { x: 200, y: 200, w: 5, h: 5 },   // fora
        { x: 40, y: -10, w: 20, h: 200 }, // atravessa
    ];
    for (const c of cuts) {
        const rest = L.subtract([r], c);
        const inter = L.intersect(r, c);
        assert.equal(L.totalArea(rest) + (inter ? L.area(inter) : 0), 10000, JSON.stringify(c));
        for (let i = 0; i < rest.length; i++) {
            for (let j = i + 1; j < rest.length; j++) {
                assert.equal(L.intersect(rest[i], rest[j]), null, "fragmentos nao se sobrepoem");
            }
        }
    }
    assert.deepEqual(L.subtract([r], { x: 0, y: 0, w: 100, h: 100 }), []);
});

test("intersect ignora retangulos que so se tocam", () => {
    assert.equal(L.intersect({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }), null);
    assert.equal(L.intersect({ x: 0, y: 0, w: 0, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), null);
});

// ------------------------------------------------------------ visibilidade

test("uma janela sozinha e visivel; a ativa e F", () => {
    const a = win({ pid: 1 });
    assert.deepEqual(states(run([a])), ["1:V"]);
    assert.deepEqual(states(run([a], { activeWindow: a })), ["1:F"]);
});

test("a maximizada cobre quem esta embaixo", () => {
    const back = win({ pid: 1 });
    const max = win({ pid: 2, frameGeometry: MAXIMIZED });
    assert.deepEqual(states(run([back, max], { activeWindow: max })), ["1:B", "2:F"]);
});

test("parcialmente coberta continua a vista", () => {
    const back = win({ pid: 1 });
    const top = win({ pid: 2, frameGeometry: { x: 100, y: 100, width: 400, height: 600 } });
    assert.deepEqual(states(run([back, top], { activeWindow: top })), ["1:V", "2:F"]);
});

test("duas janelas juntas cobrem uma terceira (uniao, nao so uma por vez)", () => {
    const back = win({ pid: 1, frameGeometry: { x: 100, y: 100, width: 800, height: 600 } });
    const left = win({ pid: 2, frameGeometry: { x: 50, y: 50, width: 450, height: 700 } });
    const right = win({ pid: 3, frameGeometry: { x: 500, y: 50, width: 450, height: 700 } });
    assert.deepEqual(states(run([back, left, right], { activeWindow: right })), ["1:B", "2:V", "3:F"]);
    // se sobra uma faixa de verdade, nao esta coberta
    const gap = win({ pid: 3, frameGeometry: { x: 560, y: 50, width: 450, height: 700 } });
    assert.deepEqual(states(run([back, left, gap], { activeWindow: gap })), ["1:V", "2:V", "3:F"]);
});

test("a ordem importa: quem esta embaixo da maximizada e que some, nao o contrario", () => {
    const max = win({ pid: 1, frameGeometry: MAXIMIZED });
    const small = win({ pid: 2 });
    assert.deepEqual(states(run([max, small], { activeWindow: small })), ["1:V", "2:F"]);
});

test("frestas de borda nao contam como visivel; uma faixa grande conta", () => {
    const back = win({ pid: 1, frameGeometry: { x: 100, y: 100, width: 800, height: 600 } });
    const sliver = win({ pid: 2, frameGeometry: { x: 99, y: 99, width: 803, height: 603 } }); // cobre com folga
    assert.deepEqual(states(run([back, sliver], { activeWindow: sliver })), ["1:B", "2:F"]);
    const almost = win({ pid: 2, frameGeometry: { x: 100, y: 100, width: 797, height: 600 } }); // 3 px x 600 = 1800 px²
    assert.deepEqual(states(run([back, almost], { activeWindow: almost })), ["1:V", "2:F"], "1800 px² > 0,25% de 480000: ainda e visivel");
    const strip = win({ pid: 2, frameGeometry: { x: 100, y: 100, width: 700, height: 600 } }); // faixa de 100 px
    assert.deepEqual(states(run([back, strip], { activeWindow: strip })), ["1:V", "2:F"]);
});

test("minimizada vira B; auxiliar minimizada nao e relatada", () => {
    const reg = win({ pid: 1, minimized: true });
    const dlg = win({ pid: 2, normalWindow: false, dialog: true, minimized: true });
    assert.deepEqual(states(run([reg, dlg])), ["1:B"]);
});

test("em outra area de trabalho ou atividade: B; em todas as areas: visivel", () => {
    const other = win({ pid: 1, desktops: [D2] });
    const here = win({ pid: 2, desktops: [D1, D2], frameGeometry: { x: 1000, y: 100, width: 300, height: 300 } });
    const all = win({ pid: 3, onAllDesktops: true, desktops: [], frameGeometry: { x: 1400, y: 100, width: 300, height: 300 } });
    const act = win({ pid: 4, activities: ["act-2"], frameGeometry: { x: 100, y: 800, width: 300, height: 200 } });
    const actOk = win({ pid: 5, activities: ["act-1", "act-3"], frameGeometry: { x: 500, y: 800, width: 300, height: 200 } });
    assert.deepEqual(states(run([other, here, all, act, actOk])), ["1:B", "2:V", "3:V", "4:B", "5:V"]);
});

test("janela de outra area de trabalho nao cobre ninguem", () => {
    const back = win({ pid: 1 });
    const hiddenMax = win({ pid: 2, frameGeometry: MAXIMIZED, desktops: [D2] });
    assert.deepEqual(states(run([back, hiddenMax])), ["1:V", "2:B"]);
});

test("mostrar a area de trabalho: tudo B", () => {
    const a = win({ pid: 1 });
    assert.deepEqual(states(run([a], { showingDesktop: true })), ["1:B"]);
});

test("terminal translucido e janela com opacidade < 1 nao cobrem o que esta embaixo", () => {
    const back = win({ pid: 1 });
    const term = win({ pid: 2, frameGeometry: MAXIMIZED, desktopFileName: "org.kde.konsole", resourceClass: "konsole" });
    assert.deepEqual(states(run([back, term], { activeWindow: term })), ["1:V", "2:F"]);
    const faded = win({ pid: 2, frameGeometry: MAXIMIZED, opacity: 0.8 });
    assert.deepEqual(states(run([back, faded], { activeWindow: faded })), ["1:V", "2:F"]);
    const solid = win({ pid: 2, frameGeometry: MAXIMIZED });
    assert.deepEqual(states(run([back, solid], { activeWindow: solid })), ["1:B", "2:F"]);
    // a lista e configuravel
    const custom = L.parseList("Meu-Terminal, org.example.app");
    assert.deepEqual(states(run([back, solid], { activeWindow: solid }, { translucent: custom })), ["1:V", "2:F"]);
});

test("na duvida, a vista: sem geometria, sem telas, fragmentacao demais", () => {
    const back = win({ pid: 1 });
    const nogeo = win({ pid: 2, frameGeometry: null });
    assert.deepEqual(states(run([back, nogeo])), ["1:V", "2:V"]);
    const max = win({ pid: 3, frameGeometry: MAXIMIZED });
    assert.deepEqual(states(run([back, max], { screens: [], virtualScreenGeometry: null, activeWindow: max })), ["1:V", "3:F"], "sem telas conhecidas nada e declarado coberto");
    // 20 x 20 janelinhas opacas em grade cobrem tudo, mas fragmentam a regiao alem do limite: a vista
    const cells = [];
    for (let i = 0; i < 20; i++) {
        for (let j = 0; j < 20; j++) {
            cells.push(win({ pid: 1000 + i * 20 + j, frameGeometry: { x: 100 + i * 40, y: 100 + j * 30, width: 40, height: 30 } }));
        }
    }
    const big = win({ pid: 1 });
    const snap = run([big, ...cells]);
    const s = snap.lines.find((l) => l.pid === 1).state;
    assert.ok(s === "V" || s === "B", "nao quebra: " + s);
});

test("fora de todas as telas ninguem ve: B; em duas telas, basta uma parte a vista", () => {
    const off = win({ pid: 1, frameGeometry: { x: -5000, y: -5000, width: 800, height: 600 } });
    assert.deepEqual(states(run([off])), ["1:B"]);
    const second = { geometry: { x: 1920, y: 0, width: 1920, height: 1080 } };
    const span = win({ pid: 1, frameGeometry: { x: 1600, y: 100, width: 800, height: 600 } }); // metade em cada tela
    const cover = win({ pid: 2, frameGeometry: { x: 1500, y: 0, width: 420, height: 1080 } }); // cobre a parte da tela 1
    assert.deepEqual(states(run([span, cover], { screens: [SCREEN, second], activeWindow: cover })), ["1:V", "2:F"]);
    const both = win({ pid: 3, frameGeometry: { x: 1500, y: 0, width: 1000, height: 1080 } });
    assert.deepEqual(states(run([span, both], { screens: [SCREEN, second], activeWindow: both })), ["1:B", "3:F"]);
});

// ------------------------------------------------------------ quem e reportado

test("painel, area de trabalho, menu e notificacao nunca entram nem cobrem", () => {
    const back = win({ pid: 1 });
    const panel = win({ pid: 50, normalWindow: false, frameGeometry: MAXIMIZED, desktopFileName: "plasmashell" });
    const popup = win({ pid: 51, normalWindow: false, frameGeometry: MAXIMIZED });
    assert.deepEqual(states(run([back, panel, popup])), ["1:V"]);
});

test("janela normal fora da barra de tarefas e auxiliar: nunca B, mesmo coberta ou minimizada", () => {
    const back = win({ pid: 1, frameGeometry: { x: 100, y: 100, width: 800, height: 600 } });
    const overlay = win({ pid: 2, skipTaskbar: true, frameGeometry: { x: 100, y: 100, width: 800, height: 600 } });
    const max = win({ pid: 3, frameGeometry: MAXIMIZED });
    assert.deepEqual(states(run([overlay, back, max], { activeWindow: max })), ["2:V", "1:B", "3:F"]);
    const hidden = win({ pid: 2, skipTaskbar: true, minimized: true });
    assert.deepEqual(states(run([hidden])), [], "drop-down escondido: nao ha o que relatar (o app fica 'sem janela')");
    const dlg = win({ pid: 4, normalWindow: false, dialog: true, frameGeometry: { x: 300, y: 300, width: 200, height: 100 } });
    assert.deepEqual(states(run([max, dlg], { activeWindow: dlg })), ["3:V", "4:F"]);
});

test("pid invalido, janela morta e lixo na pilha sao ignorados sem quebrar", () => {
    const ok = win({ pid: 1 });
    const nopid = win({ pid: -1 });
    const zero = win({ pid: 0 });
    const dead = win({ pid: 2, deleted: true });
    const stale = { get pid() { throw new Error("objeto destruido"); } };
    assert.deepEqual(states(run([nopid, zero, dead, null, undefined, stale, ok])), ["1:V"]);
});

test("quando o foco vai para um painel, vale a ultima janela de app ativa", () => {
    const app = win({ pid: 1 });
    const panel = win({ pid: 50, normalWindow: false });
    const state = L.createState();
    L.noteActivated(state, app);
    L.noteActivated(state, panel); // painel nao e janela de app: nao troca
    const snap = L.snapshot(ws([app, panel], { activeWindow: panel }), undefined, state);
    assert.deepEqual(states(snap), ["1:F"]);
    L.noteRemoved(state, app);
    assert.deepEqual(states(L.snapshot(ws([app, panel], { activeWindow: panel }), undefined, state)), ["1:V"]);
    // a ultima ativa escondida nao e F
    const min = win({ pid: 3, minimized: true });
    const st2 = L.createState();
    L.noteActivated(st2, min);
    assert.deepEqual(states(L.snapshot(ws([min], { activeWindow: null }), undefined, st2)), ["3:B"]);
});

test("o nome e o identificador do app (arquivo .desktop), com reservas", () => {
    assert.equal(L.appName(win({ desktopFileName: "org.kde.kate.desktop" })), "org.kde.kate");
    assert.equal(L.appName(win({ desktopFileName: "", resourceClass: "Firefox" })), "Firefox");
    assert.equal(L.appName(win({ desktopFileName: "", resourceClass: "", resourceName: "foo" })), "foo");
    assert.equal(L.appName(win({ desktopFileName: undefined, resourceClass: undefined, resourceName: undefined, caption: "So titulo" })), "So titulo");
});

// ------------------------------------------------------------ o texto do Report

test("formato: pid TAB estado TAB nome, uma por linha; nome sem TAB nem quebra de linha", () => {
    const a = win({ pid: 7, desktopFileName: "a\tb\nc\u0001d" });
    const text = run([a]).text;
    assert.equal(text, "7\tV\ta b c d\n");
    assert.equal(L.format([]), "");
    const long = L.format([{ pid: 1, state: "B", name: "x".repeat(500) }]);
    assert.equal(long.length, "1\tB\t".length + 96 + 1);
});

test("o relatorio e sempre o estado completo e na ordem da pilha", () => {
    const a = win({ pid: 1, frameGeometry: { x: 0, y: 0, width: 300, height: 300 } });
    const b = win({ pid: 2, frameGeometry: { x: 400, y: 0, width: 300, height: 300 } });
    const c = win({ pid: 3, minimized: true });
    const text = run([a, b, c], { activeWindow: b }).text;
    assert.equal(text, "1\tV\torg.example.app\n2\tF\torg.example.app\n3\tB\torg.example.app\n");
    assert.equal(run([a, b, c], { activeWindow: b }).text, text, "deterministico");
});

test("o corte de janelas guarda as do topo da pilha", () => {
    const many = [];
    for (let i = 0; i < L.MAX_WINDOWS + 50; i++) {
        many.push(win({ pid: 10 + i, frameGeometry: { x: (i % 40) * 40, y: Math.floor(i / 40) * 40, width: 30, height: 30 } }));
    }
    const snap = run(many);
    assert.equal(snap.lines.length, L.MAX_WINDOWS);
    assert.equal(snap.lines[snap.lines.length - 1].pid, 10 + L.MAX_WINDOWS + 49);
});

test("parseList", () => {
    assert.deepEqual(L.parseList(" Konsole, foot;kitty  x,,"), ["konsole", "foot", "kitty", "x"]);
    assert.deepEqual(L.parseList(undefined), []);
});

// ------------------------------------------------------------ o QML so chama o que existe

test("main.qml usa apenas funcoes e valores que o logic.js define", () => {
    const qml = fs.readFileSync(path.join(ROOT, "contents", "ui", "main.qml"), "utf8");
    const used = new Set([...qml.matchAll(/\bLogic\.([A-Za-z_]\w*)/g)].map((m) => m[1]));
    assert.ok(used.size >= 5, "o QML deveria usar varias funcoes do Logic");
    for (const name of used) {
        assert.ok(name in L, `main.qml usa Logic.${name}, que logic.js nao define`);
    }
    assert.match(qml, /import "\.\.\/code\/logic\.js" as Logic/);
    assert.match(qml, /\bimport org\.kde\.kwin\b/);
    // chaves e parenteses balanceados (erro de digitacao no QML so apareceria dentro do Plasma)
    const bare = qml.replace(/\/\/.*$/gm, "").replace(/"(?:[^"\\]|\\.)*"/g, '""');
    for (const [open, close] of [["{", "}"], ["(", ")"], ["[", "]"]]) {
        assert.equal(bare.split(open).length, bare.split(close).length, `${open}${close} desbalanceados`);
    }
});

test("metadata.json: pacote de script declarativo do KWin 6", () => {
    const md = JSON.parse(fs.readFileSync(path.join(ROOT, "metadata.json"), "utf8"));
    assert.equal(md.KPackageStructure, "KWin/Script");
    assert.equal(md["X-Plasma-API"], "declarativescript");
    assert.equal(md["X-Plasma-MainScript"], "ui/main.qml");
    assert.equal(md.KPlugin.Id, "nextk-oomd-detector");
    assert.equal(md.KPlugin.License, "GPL-3.0-or-later");
    assert.ok(fs.existsSync(path.join(ROOT, "contents", md["X-Plasma-MainScript"])));
});
