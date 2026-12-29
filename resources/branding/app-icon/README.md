# App icon

The sitting snow leopard in silver on a near-black tile. Its shape is the one in
`../cowork-os-sl-mark-ink.svg`; keep the paths identical. It sits right of
center because the body is heavier than the tail. These are Icon Composer documents; open
them in Icon Composer (part of Xcode) to edit.

| Document | Used for |
| --- | --- |
| `app-icon.icon` | 128 px and larger |
| `app-icon-64.icon` | 48 and 64 px, with the leopard slightly larger |
| `app-icon-32.icon` | 16 and 32 px in `build/icon.ico`, larger again |

To rebuild `build/icon.icns`, `build/icon.png` and `build/icon.ico`:

1. Export each document at 1024 px with Icon Composer (platform macOS, rendition Default).
2. Scale the export to 824 px and center it on a transparent 1024 px canvas (52 on 64 px), with a
   30% black shadow, 10 px down and 10 px blur.
3. Leave the 16 and 32 px pictures out of the `.icns`. macOS 26 and later put a second tile around
   them, but scale the larger pictures down cleanly.
