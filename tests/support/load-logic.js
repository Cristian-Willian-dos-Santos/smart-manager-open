// SPDX-License-Identifier: GPL-3.0-or-later
//
// Carrega kwin-script/contents/code/logic.js fora do Qt, como o QML o carregaria: a primeira linha
// (`.pragma library`) e uma diretiva do QML e sai antes de executar; todas as funcoes e variaveis de
// topo viram exportacoes (o QML faz o mesmo com bibliotecas JS). Roda no mesmo "realm" do chamador:
// um vm.createContext criaria Arrays de outro realm e o deepEqual estrito do Node reclamaria.

"use strict";
const fs = require("node:fs");
const path = require("node:path");

const LOGIC_PATH = path.join(__dirname, "..", "..", "kwin-script", "contents", "code", "logic.js");

function loadLogic() {
    const text = fs.readFileSync(LOGIC_PATH, "utf8");
    if (!/^\.pragma library\n/.test(text)) throw new Error("o QML exige `.pragma library` na primeira linha");
    const src = text.replace(/^\.pragma library\n/, "");
    const names = [...src.matchAll(/^(?:function|var)\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]);
    const exported = {};
    new Function("exported", src + "\n;" + names.map((n) => `exported.${n} = ${n};`).join(""))(exported);
    return exported;
}

module.exports = { loadLogic, LOGIC_PATH };
