# Ledger XAU – Logo & Brand-Info

Teil der Familie **Ledger XAU · Vira · SmartTag** – Konzept *„One line, one gold point“*:
eine elfenbeinfarbene Linie + ein Goldpunkt auf dunklem Ink-Grund (Option B, gemeinsamer Hintergrund).

**Bedeutung:** Das „L“ des Ledgers läuft in eine Kurslinie aus, die zum Goldpunkt (XAU) steigt – Journal + Meta-Analyse in einer Geste.

## Farben
| Rolle | Hex |
|---|---|
| Hintergrund (Ink) | `#0C0E12` |
| Rahmen (nur abgerundete Variante) | `#2A2F38` |
| Linie (Ivory) | `#F4EEDF` |
| Punkt / Akzent (Gold) | `#E8B94A` |

Schrift für Wortmarke/UI-Titel: **Space Grotesk 700**, Fließtext **Inter**. Wortmarke: `Ledger XAU` + goldener Punkt → **Ledger XAU<span>.</span>**

## Dateien
| Datei | Wofür |
|---|---|
| `svg/ledger-xau-square.svg`, `png/ledger-xau-square-1024.png` | App-Icon (iOS/macOS/App Store – vollflächig, OS rundet selbst) |
| `png/ledger-xau-square-180.png` | `apple-touch-icon` |
| `png/ledger-xau-square-192.png`, `-512` (rounded) | PWA / Android `manifest.json` |
| `png/ledger-xau-maskable-512.png`, `svg/ledger-xau-maskable.svg` | PWA `purpose: "maskable"` / Android adaptive (Motiv in Safe-Zone) |
| `svg/ledger-xau-rounded.svg`, `png/ledger-xau-rounded-*.png` | Web, README, Splash, Social – mit Rundung + feinem Rahmen |
| `svg/ledger-xau-rounded-small.svg`, `favicon.ico`, `png/ledger-xau-favicon-32.png` | Favicon / kleine Größen (dickere Linie) |
| `svg/ledger-xau-mark.svg` | Nur Zeichen, transparent – für In-App-Header auf dunklem Grund |

## Prompt zum Einfügen in den Projekt-Chat
> Ersetze das App-Logo/Icon in diesem Projekt durch die Dateien in diesem Ordner (`ledger-xau-brand/`).
> 1. Finde alle bestehenden Icon-/Logo-Stellen (App-Icon-Set, `AppIcon.appiconset`, `manifest.json`, `favicon`, `apple-touch-icon`, `public/`/`assets/`, Splash, README-Header) und ersetze sie mit den passenden Dateien laut Tabelle in `README.md`.
> 2. Fehlende Größen aus `svg/ledger-xau-square.svg` (App-Icon) bzw. `svg/ledger-xau-rounded-small.svg` (≤ 48 px) erzeugen.
> 3. Theme-/Akzentfarben: Hintergrund `#0C0E12`, Akzent `#E8B94A`, Text-Hell `#F4EEDF` – wo `theme_color`/`background_color` gesetzt sind, angleichen.
> 4. Alte Icon-Dateien entfernen, die nicht mehr referenziert werden. Danach kurz auflisten, was geändert wurde.
