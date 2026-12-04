# SPDX-License-Identifier: GPL-3.0-or-later
{
  description = "Pristine: o lado aberto do gerenciador de memória (script do KWin e contrato D-Bus)";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-26.05";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAll (pkgs: rec {
        kwin-script = pkgs.callPackage ./default.nix { };
        default = kwin-script;
      });

      # `nix flake check`: roda os testes da lógica do script (Node, sem Qt) e confere o pacote
      checks = forAll (pkgs: {
        logic = pkgs.runCommand "nextk-oomd-kwin-logic-tests" { nativeBuildInputs = [ pkgs.nodejs ]; } ''
          cp -r ${self} src && chmod -R u+w src && cd src
          node --test tests/logic.test.js
          touch $out
        '';
        package = self.packages.${pkgs.stdenv.hostPlatform.system}.kwin-script;
      });
    };
}
