.pragma library

// SPDX-License-Identifier: GPL-3.0-or-later
//
// Pristine — detector de janelas para o KWin (Plasma 6).
//
// Este arquivo e a LOGICA PURA do script: decide, para cada janela, se ela esta em primeiro plano
// (F), a vista (V) ou fora de vista (B) e monta o relatorio que o daemon de sessao do gerenciador
// de memoria espera em org.nextk.OomdSession.Report(s) (docs/CONTRATO-DBUS.md).
//
// Nada aqui depende de Qt: os objetos do KWin (`Workspace`, `Window`) so sao LIDOS pelos nomes de
// propriedade documentados, e tudo o que se le passa por defesas (try/catch, valores ausentes),
// porque o script roda dentro do compositor e nunca pode derruba-lo nem mentir por descuido.
// O Node executa a mesma logica nos testes (tests/logic.test.js) com objetos de mentira.
//
// REGRA DE OURO: errar sempre para o lado "a vista". Dizer "a vista" para quem esta escondido so
// perde uma economia; dizer "fora de vista" para quem o usuario esta vendo congelaria a janela dele.

var VERSION = 2;

// O daemon descarta relatorios com mais de 2048 janelas; cortamos antes (ficam as do topo da pilha).
var MAX_WINDOWS = 1024;
// Fragmentos de area descoberta que acompanhamos por janela; passou disso, na duvida: a vista.
var MAX_FRAGMENTS = 64;
var MAX_NAME = 96;

// Janelas destas classes costumam ter fundo translucido (terminais): o que esta embaixo continua
// aparecendo, entao elas NAO contam como cobertura. O KWin nao diz se o conteudo da janela tem alfa.
var DEFAULT_TRANSLUCENT = ["konsole", "yakuake", "kitty", "alacritty", "foot", "wezterm", "ghostty", "tilix", "terminator"];

// ---------------------------------------------------------------- utilitarios

function str(v) {
    return (v === undefined || v === null) ? "" : String(v);
}

/** "a, b;c" -> ["a","b","c"] (minusculas, sem vazios). */
function parseList(text) {
    var out = [];
    var parts = str(text).toLowerCase().split(/[\s,;]+/);
    for (var i = 0; i < parts.length; i++) {
        if (parts[i].length > 0) out.push(parts[i]);
    }
    return out;
}

function lastComponent(s) {
    var i = s.lastIndexOf(".");
    return i >= 0 ? s.substring(i + 1) : s;
}

// ---------------------------------------------------------------- geometria

function area(r) {
    return Math.max(0, r.w) * Math.max(0, r.h);
}

function intersect(a, b) {
    var x0 = Math.max(a.x, b.x);
    var y0 = Math.max(a.y, b.y);
    var x1 = Math.min(a.x + a.w, b.x + b.w);
    var y1 = Math.min(a.y + a.h, b.y + b.h);
    if (!(x1 > x0) || !(y1 > y0)) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** rects \ cut: lista de retangulos que cobre exatamente o que sobra (sem sobreposicao entre si). */
function subtract(rects, cut) {
    var out = [];
    for (var i = 0; i < rects.length; i++) {
        var r = rects[i];
        var c = intersect(r, cut);
        if (!c) {
            out.push(r);
            continue;
        }
        if (c.y > r.y) out.push({ x: r.x, y: r.y, w: r.w, h: c.y - r.y });                                 // faixa de cima
        if (c.y + c.h < r.y + r.h) out.push({ x: r.x, y: c.y + c.h, w: r.w, h: r.y + r.h - (c.y + c.h) }); // faixa de baixo
        if (c.x > r.x) out.push({ x: r.x, y: c.y, w: c.x - r.x, h: c.h });                                 // esquerda
        if (c.x + c.w < r.x + r.w) out.push({ x: c.x + c.w, y: c.y, w: r.x + r.w - (c.x + c.w), h: c.h }); // direita
    }
    return out;
}

function totalArea(rects) {
    var s = 0;
    for (var i = 0; i < rects.length; i++) s += area(rects[i]);
    return s;
}

// ---------------------------------------------------------------- o que e cada janela

/**
 * "regular": janela normal da barra de tarefas (a unica que pode ser declarada fora de vista).
 * "aux": dialogo, utilitario, barra de ferramentas ou janela normal que nao aparece na barra de
 *        tarefas (overlays, drop-downs): so entra como "a vista", nunca como "fora de vista".
 * "": painel, area de trabalho, menu, dica, notificacao... nao e relatada nem cobre ninguem.
 */
function kindOf(w) {
    if (!w || w.deleted === true) return "";
    if (!(Number(w.pid) > 0)) return "";
    if (w.normalWindow === true && w.skipTaskbar !== true) return "regular";
    if (w.normalWindow === true || w.dialog === true || w.utility === true || w.toolbar === true) return "aux";
    return "";
}

/** Identificador do app: arquivo .desktop (Wayland: app_id) > classe > nome do recurso > titulo. */
function appName(w) {
    var id = str(w.desktopFileName);
    if (id.length > 8 && id.substring(id.length - 8) === ".desktop") id = id.substring(0, id.length - 8);
    return id || str(w.resourceClass) || str(w.resourceName) || str(w.caption);
}

function isTranslucent(w, list) {
    var tokens = [str(w.desktopFileName), str(w.resourceClass), str(w.resourceName)];
    for (var i = 0; i < tokens.length; i++) {
        var t = tokens[i].toLowerCase();
        if (t.length === 0) continue;
        var l = lastComponent(t);
        for (var j = 0; j < list.length; j++) {
            if (list[j] === t || list[j] === l) return true;
        }
    }
    return false;
}

function inList(arr, item) {
    for (var i = 0; i < arr.length; i++) {
        if (arr[i] === item) return true;
    }
    return false;
}

/** A janela esta na tela AGORA? (nao minimizada/oculta, na area de trabalho e atividade atuais) */
function isMapped(w, ctx) {
    if (w.minimized === true || w.hidden === true) return false;
    if (ctx.showingDesktop) return false;
    if (w.onAllDesktops !== true) {
        var d = w.desktops;
        if (d && d.length > 0 && ctx.currentDesktop !== undefined && ctx.currentDesktop !== null) {
            if (!inList(d, ctx.currentDesktop)) return false;
        }
    }
    var a = w.activities;
    if (a && a.length > 0 && ctx.currentActivity) {
        if (!inList(a, ctx.currentActivity)) return false;
    }
    return true;
}

function rectOf(g) {
    if (!g) return null;
    var x = Number(g.x), y = Number(g.y), w = Number(g.width), h = Number(g.height);
    if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return null;
    return { x: x, y: y, w: w, h: h };
}

function screenRects(ws) {
    var out = [];
    var list = ws.screens;
    if (list && list.length > 0) {
        for (var i = 0; i < list.length; i++) {
            var r = rectOf(list[i] ? list[i].geometry : null);
            if (r && r.w > 0 && r.h > 0) out.push(r);
        }
    }
    if (out.length === 0) {
        var v = rectOf(ws.virtualScreenGeometry);
        if (v && v.w > 0 && v.h > 0) out.push(v);
    }
    return out; // vazio = nao sabemos: classify() trata tudo como a vista
}

// ---------------------------------------------------------------- decisao

/**
 * wins: em ordem de empilhamento (de baixo para cima); cada item:
 *   { pid, name, frame:{x,y,w,h}, kind:"regular"|"aux", mapped, occludes, active }
 * screens: [{x,y,w,h}] (vazio = desconhecido)
 * Devolve [{ pid, state:"F"|"V"|"B", name }], na mesma ordem.
 *
 * Uma janela esta "coberta" quando o que sobra dela na tela, depois de tirar as areas das janelas
 * opacas acima dela, e desprezivel (<= 0,25% ou <= 200 px²: so frestas de borda).
 */
function classify(wins, screens) {
    var out = [];
    for (var i = 0; i < wins.length; i++) {
        var w = wins[i];
        if (!(w.pid > 0)) continue;
        var state;
        if (!w.mapped) {
            if (w.kind !== "regular") continue; // auxiliar escondida: nao relata (nao cria alegacao de "fora de vista")
            state = "B";
        } else if (w.active) {
            state = "F";
        } else if (w.kind === "regular" && isCovered(wins, i, screens)) {
            state = "B";
        } else {
            state = "V";
        }
        out.push({ pid: w.pid, state: state, name: w.name });
    }
    return out;
}

function isCovered(wins, index, screens) {
    var w = wins[index];
    var frame = w.frame;
    if (!frame || !(area(frame) > 0)) return false;   // sem geometria ainda: na duvida, a vista
    if (!screens || screens.length === 0) return false; // sem saber as telas: na duvida, a vista

    var region = [];
    for (var s = 0; s < screens.length; s++) {
        var part = intersect(frame, screens[s]);
        if (part) region.push(part);
    }
    if (region.length === 0) return true;              // inteira fora de todas as telas: ninguem a ve
    var base = totalArea(region);
    var eps = Math.max(200, base * 0.0025);

    for (var j = index + 1; j < wins.length; j++) {
        var o = wins[j];
        if (!o.mapped || !o.occludes || !o.frame) continue;
        region = subtract(region, o.frame);
        if (region.length === 0) return true;
        if (region.length > MAX_FRAGMENTS) return false; // fragmentou demais: na duvida, a vista
    }
    return totalArea(region) <= eps;
}

// ---------------------------------------------------------------- relatorio

function cleanName(s) {
    var t = str(s).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/^\s+|\s+$/g, "");
    return t.length > MAX_NAME ? t.substring(0, MAX_NAME) : t;
}

/** O texto do Report: uma janela por linha, `pid TAB estado TAB nome`. */
function format(lines) {
    var text = "";
    for (var i = 0; i < lines.length; i++) {
        text += lines[i].pid + "\t" + lines[i].state + "\t" + cleanName(lines[i].name) + "\n";
    }
    return text;
}

// ---------------------------------------------------------------- leitura do KWin

function createState() {
    return { lastActive: null };
}

/** Chamar em Workspace.windowActivated: guarda a ultima janela de app ativa (o foco pode ir para um painel). */
function noteActivated(state, w) {
    if (w && kindOf(w) !== "") state.lastActive = w;
}

function noteRemoved(state, w) {
    if (state.lastActive === w) state.lastActive = null;
}

/**
 * Le o Workspace do KWin e devolve { lines, text }.
 *   cfg:   { translucent: [classes] }  (opcional)
 *   state: createState()
 */
function snapshot(ws, cfg, state) {
    var order = ws.stackingOrder || [];
    var ctx = {
        currentDesktop: ws.currentDesktop,
        currentActivity: ws.currentActivity,
        showingDesktop: ws.showingDesktop === true
    };
    var translucent = (cfg && cfg.translucent) ? cfg.translucent : DEFAULT_TRANSLUCENT;
    var activeWin = ws.activeWindow;
    if (kindOf(activeWin) === "" && state) activeWin = state.lastActive;

    var start = Math.max(0, order.length - MAX_WINDOWS);
    var wins = [];
    for (var i = start; i < order.length; i++) {
        try {
            var w = order[i];
            var kind = kindOf(w);
            if (kind === "") continue;
            var mapped = isMapped(w, ctx);
            var opacity = (w.opacity === undefined || w.opacity === null) ? 1 : Number(w.opacity);
            wins.push({
                pid: Number(w.pid),
                name: appName(w),
                frame: rectOf(w.frameGeometry),
                kind: kind,
                mapped: mapped,
                occludes: mapped && opacity >= 0.999 && !isTranslucent(w, translucent),
                active: mapped && !!activeWin && w === activeWin
            });
        } catch (e) {
            // janela que morreu no meio da leitura (a pilha as vezes guarda referencias velhas): ignora
        }
    }
    var lines = classify(wins, screenRects(ws));
    return { lines: lines, text: format(lines) };
}
