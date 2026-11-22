This folder is where the optional frozen Python engine (engine.exe) lands if
you ever run `npm run build:engine` (needs Python + pyinstaller).

It is kept here even when empty on purpose: the Windows build copies this
folder into the app's resources, and electron-builder stops with an error if
the folder is missing entirely.

Without engine.exe the app simply uses the Python already installed on the
machine, together with the .py files that are copied next to it. That is the
normal setup, and the TP Manager says which one it found when it starts.
