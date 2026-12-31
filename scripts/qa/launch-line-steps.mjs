/**
 * Steps for the line under the message box, on Home and in Build. Its choices are menus:
 * "Where to work" (local, worktree, compare, and Build's computers), "Starting branch" and
 * "Number of versions". A button's data-value is the current choice.
 */
export const launchButton = (page, name) =>
  page.getByRole("button", { name: new RegExp("^" + name + ":") }).first();

export const launchValue = (page, name) => launchButton(page, name).getAttribute("data-value");

const item = (page, value) => page.locator(`.launch-menu [role="menuitemradio"][data-value="${value}"]`);

export async function openLaunchMenu(page, name) {
  await launchButton(page, name).press("Enter");
  await page.getByRole("menu", { name, exact: true }).waitFor();
}

export async function closeLaunchMenu(page) {
  await page.keyboard.press("Escape");
  await page.locator(".launch-menu").waitFor({ state: "detached" });
}

export async function chooseLaunch(page, name, value) {
  await openLaunchMenu(page, name);
  await item(page, value).press("Enter");
  await page.locator(".launch-menu").waitFor({ state: "detached" });
}

/** Whether the menu offers this choice now. Leaves the menu closed. */
export async function launchOffers(page, name, value) {
  await openLaunchMenu(page, name);
  const offered = await item(page, value).isEnabled();
  await closeLaunchMenu(page);
  return offered;
}
