# Linux Installation

CoWork OS has a desktop app for 64-bit (x64) Linux, as a `.deb` for Ubuntu and Debian and an `.rpm` for Fedora. Both are on [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest) from 0.5.70 on.

For a server without a screen, use the [packaged headless server](vps-linux.md) instead. For containers and CI jobs there is the standalone [`cowork` command line](cli.md#first-run).

| System | Package | Tested before each release |
| --- | --- | --- |
| Ubuntu 22.04 or later, Debian 12 or later | `cowork-os_<version>_amd64.deb` | Installed, started and removed on Ubuntu 22.04, 24.04 and the newest LTS, and on Debian 12 |
| Current Fedora | `cowork-os-<version>.x86_64.rpm` | Installed, started and removed on the latest Fedora |

There is no ARM build, AppImage, Snap or Flatpak. On other distributions, [`npm install -g cowork-os`](getting-started.md#step-1-install-and-open-the-desktop-app) builds the app on your computer with Node.js 24.

## Install

Download the package from [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest), then install it from the folder it is in.

Ubuntu and Debian:

```bash
sudo apt install ./cowork-os_*_amd64.deb
```

Fedora:

```bash
sudo dnf install ./cowork-os-*.x86_64.rpm
```

Open **CoWork OS** from the app menu, or run `cowork-os`.

The packages are not signed. To check a download, compare it with the `sha512` value of the same file in the release's `latest-linux.yml`:

```bash
openssl dgst -sha512 -binary cowork-os_*_amd64.deb | base64 -w0
```

## Updates

CoWork finds, downloads and installs new versions by itself, as on macOS and Windows. Linux asks for your password when the update is installed. If you close that window, nothing changes and you can try again. The packages don't add a software repository, so `apt upgrade` and `dnf upgrade` don't update CoWork OS.

## Shell commands and the sandbox

macOS has a sandbox of its own for shell commands. Linux has none that CoWork can use for everyday work, so what happens depends on the session's access and on whether Docker is running when CoWork first looks for it:

| | Without Docker | With Docker running |
| --- | --- | --- |
| **Ask for approval**, **Approve for me** and custom profiles | CoWork asks before each command, also when a rule or profile would otherwise allow it. An approved command runs with your full user permissions | Commands go to a container. It takes only folders that the session can read but not change. In any other folder, commands are refused, because the container can't protect the folder's Git and policy files |
| **Full access** | Commands run directly on your computer | The same |
| Unattended tasks, such as routines | Commands can't run outside Full access, because nobody can answer | As above |

So for ordinary sessions, stop Docker to approve commands one by one, or use Full access where you trust the work. Files can be read and changed in every case, because CoWork's own file tools don't need a sandbox.

**Settings > Security > Permissions** says which case applies. After you stop Docker, press **Check again** there. An administrator can refuse commands without a sandbox altogether with `requireSandboxForShell`; see [Admin policies](admin-policies.md).

This is separate from Chromium's sandbox, which keeps the web pages you open in the built-in browser away from your computer. That one is always on: the package installs the AppArmor profile it needs on Ubuntu 24.04 and later, and CoWork doesn't start without it.

## What works on Linux

Sessions, files, documents, the built-in browser, the terminal, channels, connectors, automations, bots, memory, Git branches and worktrees, deep links and keeping the computer awake work as on the other systems. These differ:

| Feature | On Linux |
| --- | --- |
| Window | Uses the frame and buttons of your desktop |
| Tray icon | Off until you turn it on in **Settings > General**. GNOME shows it only with the AppIndicator extension, which Ubuntu includes |
| Quick task shortcut (Ctrl+Shift+Space) | Works in X11 sessions. A Wayland desktop may not pass it to CoWork; use the tray icon there |
| Stored keys and sign-ins | Protected by GNOME Keyring or KWallet. Without one of them CoWork uses its own key file, and the browser's saved logins stay off. See [Secrets Encryption](secrets-encryption.md#linux) |
| Current location | Needs GeoClue |
| Screen context (Chronicle) | X11 sessions only. Wayland asks you before every single capture, so it stays off there |
| Meeting recorder | Records the microphone. Recording the computer's sound is not tested on Linux |
| Computer use | Full control in X11 sessions. In a Wayland session only buttons, menus and text fields work, without keys, scrolling or dragging. **Settings > Tools & Integrations > Built-in Tools > Computer use** says what your desktop allows. See [Linux behavior](computer-use.md#linux-behavior) |
| Live session, dictation, voice tasks, capturing the window in front | macOS only |
| iMessage, Apple Notes, Reminders and other Mac apps, MLX models | macOS only |

## Uninstall

```bash
sudo apt remove cowork-os    # Ubuntu and Debian
sudo dnf remove cowork-os    # Fedora
```

Your settings and data stay in `~/.config/cowork-os/`. To delete them too, see [Uninstall CoWork OS](uninstall.md).

## Build the packages yourself

On an x64 Linux computer with Node.js 24 and `rpmbuild` (`sudo apt install rpm`):

```bash
npm ci
npm run package
npm run package:linux:smoke   # installs, starts and removes the package; needs xvfb and sudo
```

The [Linux desktop package](../.github/workflows/linux-desktop-package.yml) workflow does the same for pull requests that change the packaging, on three Ubuntu versions, Debian 12 and Fedora.
