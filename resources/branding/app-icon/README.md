# App icon

The sitting snow leopard: silver on a near-black tile in dark mode, graphite on a white tile in
light mode. Its shape is the one in `../cowork-os-sl-mark-ink.svg`; keep the paths identical. It
sits right of center because the body is heavier than the tail. These are Icon Composer documents;
open them in Icon Composer (part of Xcode) to edit.

| Document | Used for |
| --- | --- |
| `app-icon.icon` | `build/Assets.car`, and pictures of 128 px and larger |
| `app-icon-64.icon` | 48 and 64 px, with the leopard slightly larger |
| `app-icon-32.icon` | 16 and 32 px in `build/icon.ico`, larger again |

In each document `Assets/mark.svg` is the dark-mode leopard, also used for the tinted and clear
styles, and `Assets/mark-light.svg` is the light-mode one.

macOS 26 and later read `build/Assets.car` and switch between the light, dark, tinted and clear
icons themselves. Older macOS shows one version that never switches: the light one if it reads the
catalog's plain bitmaps, the dark one if it falls back to `build/icon.icns` (not checked on a real
Mac). Windows and Linux show the dark tile.

To rebuild `build/Assets.car`, copy `app-icon.icon` to `AppIcon.icon` and compile it with Xcode 26
or later:

```bash
xcrun actool AppIcon.icon --compile . --app-icon AppIcon --include-all-app-icons \
  --output-partial-info-plist partial.plist --enable-on-demand-resources NO \
  --target-device mac --minimum-deployment-target 26.0 --platform macosx
```

To rebuild `build/icon.icns`, `build/icon.ico`, `build/icon.png` (dark) and `build/icon-light.png`:

1. Export each document at 1024 px with Icon Composer (platform macOS, rendition Dark or Default).
2. Scale the export to 824 px and center it on a transparent 1024 px canvas (52 on 64 px), with a
   30% black shadow, 10 px down and 10 px blur.
3. Leave the 16 and 32 px pictures out of the `.icns`. macOS 26 and later put a second tile around
   them, but scale the larger pictures down cleanly.
