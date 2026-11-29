# NetSim Firewall Lab — Compilation Desktop (Windows .exe, macOS, Linux)

Ce projet est configuré avec **Electron** et **electron-builder** pour produire une application desktop native hors-ligne sous Windows, macOS et Linux (avec dialogues natifs d’enregistrement JSON, PNG et PDF).

## Prérequis
- Node.js 20+
- npm 10+

## Méthode 1 — Windows en 1 clic (`build-windows.bat`)
Sur Windows, double-cliquez simplement sur **`build-windows.bat`** à la racine du projet.
Le script installe les dépendances, compile l’application et ouvre directement le dossier `release/` contenant :
- L’installeur Windows (`NetSim Firewall Lab Setup *.exe`)
- L’exécutable portable sans installation (`NetSim Firewall Lab *.exe`)

## Méthode 2 — Ligne de commande (Windows / macOS / Linux)
```bash
npm install
npm install -D electron electron-builder

# Générer selon votre plateforme :
npm run dist:win     # Windows (.exe installateur + portable)
npm run dist:mac     # macOS (.dmg universal Intel + Apple Silicon)
npm run dist:linux   # Linux (.AppImage et .deb)
```

## Méthode 3 — Compilation automatique dans le cloud (GitHub Actions)
Le fichier `.github/workflows/build-desktop.yml` compile automatiquement les exécutables Windows (`.exe`), macOS (`.dmg`) et Linux (`.AppImage` / `.deb`) sur les runners GitHub dès qu’un tag `v*` est poussé ou via le déclenchement manuel (`Actions → Build Desktop Executables → Run workflow`).
