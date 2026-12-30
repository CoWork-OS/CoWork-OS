# Phone screen

You can keep the screen of an iPhone simulator or an Android phone beside a session. You see it live, click and type on it, and put a picture of it into your message. That helps when a session builds an app and you want to try it, or show what looks wrong.

You use the phone yourself here. Agents get no access through this screen. For an agent that uses an Android phone, see [Android phone control](android-phone-control.md).

## What it needs

- **iPhone and iPad simulators**: a Mac with Xcode and at least one simulator. The first time, CoWork builds a small helper with Xcode's compiler, which takes a second or two.
- **Android emulators**: Android Studio, or the Android SDK with `emulator` and `adb`, on macOS, Windows or Linux.
- **An Android phone**: `adb`, a USB cable and **USB debugging** turned on in the phone's developer options. The phone asks once whether it trusts this computer.

**Open phone screen** appears only when this computer has one of them, and only in the desktop app.

## Open it

Choose **Open phone screen** in a session's **…** menu, or press **Cmd+K** (**Ctrl+K**) and type `phone`. Pick a phone from the list. Phones that are on come first, and the others have **Start**. The first start of a simulator or emulator can take a few minutes. No other window opens for it.

CoWork remembers the phone for each project and shows it again next time if it is still on. To change it, click its name at the top.

## Use it

| To | Do this |
| --- | --- |
| Tap, or press and hold | Click, or hold the mouse button |
| Swipe | Drag |
| Scroll | Use the wheel or two fingers on the trackpad |
| Pinch or turn with two fingers, simulators only | Hold **Option** and drag |
| Type | Click the screen, then type. A blue line shows that it takes your keys, and **Tab** leaves it |
| Paste text from this computer | **Cmd+V** (**Ctrl+V**) |
| Go to the home screen | **Home**, or swipe up from the lower edge |

**Back** and **Recent apps** are there for Android. **Turn** turns a simulator or emulator on its side; CoWork leaves the settings of a real phone alone. **…** has **Lock**, and **Turn off** for simulators and emulators.

**Add picture to message** puts a full-size picture of the screen into this session's message box. Nothing is sent until you send it.

CoWork shows the phone only while you can see it. When you close the panel or hide the window, it stops looking, and the phone stays on. When you quit CoWork, it turns off the simulators and emulators that it started, and no others.

## What it can't do

- **Real iPhones** are not supported, only simulators.
- **Sound** is not played.
- **Protected screens** on Android, such as some banking apps and passwords, are black.
- **Letters outside plain English** can't be typed on Android from a computer, for example `é` or `日`. CoWork leaves them out and says which. Simulators take them.
- **Long texts** arrive slowly on Android, at about 15 characters a second.
- **A new Xcode** can change the parts of it that CoWork uses to show a simulator. CoWork then says **This Xcode version is not supported**, and the simulator still works in Apple's Simulator app.

## When it doesn't work

| It says | Do this |
| --- | --- |
| **Allow USB debugging on the phone** | Unlock the phone and tap **Allow** |
| **… is not connected** | Check the cable, or start the emulator again. The screen comes back by itself |
| **No phones found** | Add a simulator in Xcode or an emulator in Android Studio, or connect a phone |

If CoWork doesn't find your Android SDK, set `ANDROID_HOME` to its folder and start CoWork again.

## Implementation

| Area | File |
| --- | --- |
| Types, channels, limits | `src/shared/phone-screen.ts`, `src/shared/phone-screen-schemas.ts` |
| One view for each window: opening, hiding, closing | `src/electron/phone/phone-screens.ts` |
| The list, starting and turning off | `src/electron/phone/phone-host.ts`, `src/electron/phone/phone-switch.ts` |
| Finding and starting the tools | `src/electron/phone/phone-tools.ts` |
| Simulators | `src/electron/phone/simulator-stream.ts`, `resources/phone-screen/ios-simulator-bridge.m` |
| Android | `src/electron/phone/android-stream.ts`, `src/electron/phone/android-input.ts` |
| IPC, only for the owner in the main window | `src/electron/ipc/phone-screen-handlers.ts` |
| The panel | `src/renderer/components/PhoneScreen/` |

The simulator helper is shipped as source and built on your Mac into CoWork's data folder, again whenever the source changes. It draws at most 30 pictures a second, and only when something changed and the panel has shown the picture before. Android sends its own screen recording as H.264, which the panel decodes.

The window names a phone only by an id, which must be in a list the main process has just read. No command is run through this computer's shell. Android's `input` runs in the phone's shell, so text is quoted for it and limited to plain characters. The tools start without CoWork's provider keys.

```bash
npx vitest run src/electron/phone src/electron/ipc/__tests__/phone-screen-handlers.test.ts src/renderer/components/PhoneScreen
node scripts/qa/drive-desktop.mjs scripts/qa/phone-screen.mjs --theme=calm --shots=/tmp/cowork-phone-screen
```

The second command uses stand-ins for the phones. To measure a real one that is on, set `COWORK_QA_PHONE` as the script's first lines say.
