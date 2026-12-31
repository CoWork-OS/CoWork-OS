import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import type { z } from "zod";
import { PHONE_SCREEN_CHANNELS as C, type PhoneViewEvent } from "../../shared/phone-screen";
import {
  DrawnPhoneFrameSchema,
  OpenPhoneSchema,
  PhoneInputRequestSchema,
  PhoneViewSchema,
  ShowPhoneSchema,
} from "../../shared/phone-screen-schemas";
import { PhoneHost, type Phones } from "../phone/phone-host";
import { PhoneScreens } from "../phone/phone-screens";
import { validateInput } from "../utils/validation";

/**
 * A live phone beside a session, for the owner in the app's own windows. Each window has its own
 * view, known by the window that sends the call, so no window can use another one's phone. A guest
 * reaches none of these: the guest allowlists don't have them.
 *
 * None of the channels has a rate limit. Touches and drawn pictures come up to 60 times a second,
 * and a limit that drops the end of a touch would leave a finger on the screen.
 */
export function setupPhoneScreenHandlers(deps: {
  isOwner(event: IpcMainInvokeEvent): boolean;
  phones?: Phones;
}): PhoneScreens {
  const windows = new Map<number, WebContents>();
  const screens = new PhoneScreens(deps.phones ?? new PhoneHost(), (owner, event) =>
    send(owner, event),
  );

  function send(owner: number, event: PhoneViewEvent): void {
    const window = windows.get(owner);
    if (window && !window.isDestroyed()) window.send(C.EVENT, event);
  }

  /** A page that is gone or loads again can't close its view, so this does. */
  function follow(window: WebContents): void {
    if (windows.has(window.id)) return;
    const owner = window.id;
    windows.set(owner, window);
    const close = () => screens.closeWindow(owner);
    window.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) close();
    });
    window.on("render-process-gone", close);
    window.once("destroyed", () => {
      close();
      windows.delete(owner);
    });
  }

  function handle<Schema extends z.ZodType, Result>(
    channel: string,
    schema: Schema | null,
    run: (owner: number, input: z.infer<Schema>, event: IpcMainInvokeEvent) => Result,
  ): void {
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!deps.isOwner(event))
        throw new Error("Phone screens open only in CoWork OS's own window");
      const input = schema ? validateInput(schema, raw, "phone screen request") : undefined;
      return run(event.sender.id, input as z.infer<Schema>, event);
    });
  }

  handle(C.AVAILABLE, null, () => screens.available());
  handle(C.LIST, null, () => screens.list());
  handle(C.OPEN, OpenPhoneSchema, (owner, request, event) => {
    follow(event.sender);
    screens.open(owner, request);
  });
  handle(C.CLOSE, PhoneViewSchema, (owner, { viewId }) => screens.close(owner, viewId));
  handle(C.SHOW, ShowPhoneSchema, (owner, { viewId, visible, side }) =>
    screens.show(owner, viewId, visible, side),
  );
  handle(C.DRAWN, DrawnPhoneFrameSchema, (owner, { viewId, frameId, failed }) =>
    screens.drawn(owner, viewId, frameId, failed === true),
  );
  handle(C.INPUT, PhoneInputRequestSchema, (owner, { viewId, input }) =>
    screens.input(owner, viewId, input),
  );
  handle(C.PICTURE, PhoneViewSchema, (owner, { viewId }) => screens.picture(owner, viewId));
  handle(C.TURN_OFF, PhoneViewSchema, (owner, { viewId }) => screens.turnOff(owner, viewId));
  return screens;
}
