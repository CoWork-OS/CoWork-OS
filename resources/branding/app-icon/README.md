# App icon

The snow leopard's head, back and tail form the C of CoWork. These are Icon Composer documents;
open them in Icon Composer (part of Xcode) to edit.

| Document | Used for |
| --- | --- |
| `app-icon.icon` | 128 px and larger |
| `app-icon-64.icon` | 48 and 64 px: three spots, no mouth |
| `app-icon-32.icon` | 16 and 32 px in `build/icon.ico`: no spots |

To rebuild `build/icon.icns`, `build/icon.png` and `build/icon.ico`:

1. Export each document at 1024 px with Icon Composer (platform macOS, rendition Default).
2. Scale the export to 824 px and center it on a transparent 1024 px canvas (52 on 64 px), with a
   30% black shadow, 10 px down and 10 px blur.
3. Leave the 16 and 32 px pictures out of the `.icns`. macOS 26 and later put a second tile around
   them, but scale the larger pictures down cleanly.
