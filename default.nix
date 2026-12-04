# SPDX-License-Identifier: GPL-3.0-or-later
#
# O script do KWin do gerenciador de memória do Pristine, instalado onde o Plasma o procura:
#   $out/share/kwin/scripts/nextk-oomd-detector/{metadata.json,contents/{ui,code}}
#
# Ativação (o Plasma só carrega o que estiver ligado em kwinrc):
#   [Plugins]
#   nextk-oomd-detectorEnabled=true
{ lib, stdenvNoCC }:

stdenvNoCC.mkDerivation {
  pname = "nextk-oomd-kwin-script";
  version = "2.0.0";

  src = lib.fileset.toSource {
    root = ./kwin-script;
    fileset = ./kwin-script;
  };

  dontConfigure = true;
  dontBuild = true;

  installPhase = ''
    runHook preInstall
    dir=$out/share/kwin/scripts/nextk-oomd-detector
    mkdir -p "$dir"
    cp -r metadata.json contents "$dir"/
    runHook postInstall
  '';

  meta = {
    description = "Script do KWin que informa quais apps estão à vista, em segundo plano ou cobertos (gerenciador de memória do Pristine)";
    license = lib.licenses.gpl3Plus;
    platforms = lib.platforms.linux;
  };
}
