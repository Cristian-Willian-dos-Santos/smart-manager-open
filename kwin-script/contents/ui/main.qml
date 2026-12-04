// SPDX-License-Identifier: GPL-3.0-or-later
//
// Pristine — detector de janelas (script do KWin, Plasma 6).
//
// Fina camada de ligacao: escuta o KWin, junta rajadas de eventos (150 ms) e entrega o estado
// COMPLETO das janelas ao daemon de sessao do gerenciador de memoria, por D-Bus
// (org.nextk.OomdSession.Report, ver docs/CONTRATO-DBUS.md). Toda a decisao de quem esta a vista
// ou coberto esta em ../code/logic.js (testada com Node).
//
// So manda uma chamada quando o relatorio MUDOU, e repete o ultimo a cada 15 s (batimento): e isso
// que prova ao daemon que o script esta vivo. Se o script parar, o daemon descarta o que sabe e o
// root descongela tudo (nenhum app fica congelado por causa de um script morto).
// Se o daemon ainda nao subiu, tenta de novo com espera crescente (2 s ate 30 s).

import QtQuick
import org.kde.kwin
import "../code/logic.js" as Logic

Item {
    id: root

    property int debounceMs: 150
    property int keepaliveMs: 15000
    property int retryMinMs: 2000
    property int retryMaxMs: 30000

    property int retryMs: retryMinMs
    property string lastText: ""
    property bool lastOk: false
    property bool warned: false
    property var logicState: Logic.createState()
    property var config: ({ translucent: Logic.DEFAULT_TRANSLUCENT })

    function readConfig(key, fallback) {
        try {
            if (typeof KWin !== "undefined" && KWin.readConfig)
                return KWin.readConfig(key, fallback);
        } catch (e) {
        }
        return fallback;
    }

    // ---------------------------------------------------------------- envio

    function refresh(force) {
        var snap;
        try {
            snap = Logic.snapshot(Workspace, root.config, root.logicState);
        } catch (e) {
            console.warn("nextk-oomd-detector: nao consegui ler as janelas: " + e);
            return;
        }
        if (!force && root.lastOk && snap.text === root.lastText)
            return;
        root.lastText = snap.text;
        call.arguments = [snap.text];
        call.call();
    }

    function sent(ok) {
        root.lastOk = ok;
        if (ok) {
            if (root.warned)
                console.info("nextk-oomd-detector: daemon de sessao respondeu");
            root.warned = false;
            root.retryMs = root.retryMinMs;
            retry.stop();
            return;
        }
        if (!root.warned) {
            root.warned = true;
            console.warn("nextk-oomd-detector: org.nextk.OomdSession nao respondeu; tento de novo sozinho");
        }
        retry.interval = root.retryMs;
        retry.restart();
        root.retryMs = Math.min(root.retryMs * 2, root.retryMaxMs);
    }

    function schedule() {
        settle.restart();
    }

    DBusCall {
        id: call
        service: "org.nextk.OomdSession"
        path: "/org/nextk/OomdSession"
        dbusInterface: "org.nextk.OomdSession"
        method: "Report"
        onFinished: root.sent(true)
        onFailed: root.sent(false)
    }

    Timer {
        id: settle
        interval: root.debounceMs
        repeat: false
        onTriggered: root.refresh(false)
    }

    // batimento: reenvia o estado mesmo sem mudanca
    Timer {
        id: keepalive
        interval: root.keepaliveMs
        repeat: true
        running: true
        onTriggered: root.refresh(true)
    }

    Timer {
        id: retry
        repeat: false
        onTriggered: root.refresh(true)
    }

    // ---------------------------------------------------------------- ligacoes com o KWin

    function connectIf(signal, handler) {
        if (signal && typeof signal.connect === "function") {
            signal.connect(handler);
            return true;
        }
        return false;
    }

    // sinais de cada janela que podem mudar o que se ve; os que a versao do KWin nao tiver sao ignorados
    readonly property var windowSignals: [
        "minimizedChanged", "hiddenChanged", "desktopsChanged", "activitiesChanged",
        "frameGeometryChanged", "fullScreenChanged", "outputChanged", "opacityChanged",
        "skipTaskbarChanged", "desktopFileNameChanged", "windowClassChanged"
    ]

    function watch(w) {
        if (!w)
            return;
        for (var i = 0; i < windowSignals.length; i++)
            connectIf(w[windowSignals[i]], root.schedule);
    }

    function hookWorkspace() {
        connectIf(Workspace.windowAdded, function (w) {
            root.watch(w);
            root.schedule();
        });
        connectIf(Workspace.windowRemoved, function (w) {
            Logic.noteRemoved(root.logicState, w);
            root.schedule();
        });
        connectIf(Workspace.windowActivated, function (w) {
            Logic.noteActivated(root.logicState, w);
            root.schedule();
        });
        var plain = ["currentDesktopChanged", "currentActivityChanged", "stackingOrderChanged",
                     "screensChanged", "virtualScreenGeometryChanged", "desktopsChanged", "showingDesktopChanged"];
        var hooked = 0;
        for (var i = 0; i < plain.length; i++) {
            if (connectIf(Workspace[plain[i]], root.schedule))
                hooked++;
        }
        console.info("nextk-oomd-detector v" + Logic.VERSION + ": " + hooked + "/" + plain.length + " sinais do Workspace ligados");
    }

    Component.onCompleted: {
        root.config = {
            translucent: Logic.parseList(readConfig("translucentClasses", Logic.DEFAULT_TRANSLUCENT.join(",")))
        };
        hookWorkspace();
        var all = Workspace.stackingOrder;
        for (var i = 0; all && i < all.length; i++)
            watch(all[i]);
        Logic.noteActivated(root.logicState, Workspace.activeWindow);
        refresh(true);
    }
}
