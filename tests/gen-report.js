#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Gera, a partir de janelas descritas em JSON, EXATAMENTE o texto que o script do KWin mandaria em
// org.nextk.OomdSession.Report(s). Serve para depurar e para o teste de contrato do repositorio do
// daemon (o texto gerado aqui e entregue ao daemon de sessao de verdade).
//
//   echo '{"windows":[{"pid":123,"desktopFileName":"org.kde.kate"}], "active":0}' | node tests/gen-report.js
//
// Entrada (stdin): {
//   "windows": [ { pid, desktopFileName, frameGeometry:{x,y,width,height}, minimized, desktops:["d1"], ... } ],  // de baixo para cima
//   "active": indice da janela ativa (opcional),
//   "currentDesktop": "d1", "currentActivity": "a1", "screens": [{x,y,width,height}], "showingDesktop": false,
//   "translucent": ["konsole"]
// }
// Qualquer propriedade de Window da API do KWin 6 pode aparecer em cada janela; o que faltar usa o padrao
// de uma janela normal de 800x600 na area de trabalho "d1".

"use strict";
const fs = require("node:fs");
const { loadLogic } = require("./support/load-logic.js");

const L = loadLogic();
const input = JSON.parse(fs.readFileSync(0, "utf8"));

const defaults = {
    normalWindow: true, skipTaskbar: false, dialog: false, utility: false, toolbar: false,
    minimized: false, hidden: false, deleted: false, onAllDesktops: false, desktops: ["d1"], activities: [],
    opacity: 1, desktopFileName: "org.example.app", resourceClass: "example", resourceName: "example",
    caption: "Titulo", frameGeometry: { x: 100, y: 100, width: 800, height: 600 },
};
const windows = (input.windows || []).map((w) => Object.assign({}, defaults, w));
const screens = (input.screens || [{ x: 0, y: 0, width: 1920, height: 1080 }]).map((g) => ({ geometry: g }));
const ws = {
    stackingOrder: windows,
    activeWindow: input.active === undefined || input.active === null ? null : windows[input.active],
    currentDesktop: input.currentDesktop || "d1",
    currentActivity: input.currentActivity || "a1",
    screens,
    virtualScreenGeometry: screens.length ? screens[0].geometry : null,
    showingDesktop: input.showingDesktop === true,
};
const cfg = input.translucent ? { translucent: L.parseList(input.translucent.join(",")) } : undefined;
process.stdout.write(L.snapshot(ws, cfg, L.createState()).text);
