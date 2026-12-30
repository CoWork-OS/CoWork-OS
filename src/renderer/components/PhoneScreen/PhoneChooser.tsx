import type { PhoneDevice, PhoneList } from "../../../shared/phone-screen";

/** The phones to choose from, before one is shown. Running ones come first in the list. */
export function PhoneChooser({
  list,
  onChoose,
}: {
  list: PhoneList | null;
  onChoose: (device: PhoneDevice) => void;
}) {
  if (!list)
    return (
      <div className="phone-screen-message" role="status">
        <p className="work-sweep">Looking for phones…</p>
      </div>
    );
  if (list.devices.length === 0)
    return (
      <div className="phone-screen-message" role="status">
        <h3>No phones found</h3>
        <p>
          Add a simulator in Xcode or an emulator in Android Studio, or connect an Android phone
          with USB debugging turned on. It appears here by itself.
        </p>
        {list.problem && <small>{list.problem}</small>}
      </div>
    );
  return (
    <div className="phone-screen-chooser">
      <h3>Choose a phone</h3>
      <ul>
        {list.devices.map((device) => (
          <li key={device.id}>
            <button type="button" onClick={() => onChoose(device)}>
              <span className="phone-screen-menu-text">
                <span>{device.name}</span>
                <small>{device.detail}</small>
              </span>
              <span className="phone-screen-menu-hint">{phoneHint(device)}</span>
            </button>
          </li>
        ))}
      </ul>
      {list.problem && <small>{list.problem}</small>}
    </div>
  );
}

/** What choosing the phone does, or what keeps it from being shown. */
export function phoneHint({ state }: PhoneDevice): string {
  if (state === "off") return "Start";
  if (state === "starting") return "Starting";
  if (state === "unauthorized") return "Not allowed yet";
  if (state === "offline") return "No answer";
  return "On";
}
