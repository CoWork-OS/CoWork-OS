# Sidebar Notices

The left sidebar has one notification area, just above **Automated sessions**. Use it for
lightweight, dismissable notices: feature discovery, tips, or a prompt to finish setting
something up. Don't add one-off banners anywhere else in the sidebar.

- Component: `src/renderer/components/sidebar/SidebarNotices.tsx`
- Styles: `src/renderer/components/sidebar/sidebar-notices.css`

Open **What’s new** to browse the deck. Closing it keeps the notices available.
An unseen service change can open the deck automatically. Opening the deck marks notices
as seen. Dismissing a notice with its close button hides that notice permanently.

The request to star the project on GitHub is not a notice. It is a toast that appears once per
profile, after 10 finished tasks and 30 seconds without input
(`src/renderer/hooks/useStarRequest.ts`). Don't add a second request here.

## Adding a notice

Append an entry to `SIDEBAR_NOTICES`:

```ts
{
  id: "my-feature-v1",             // stable and unique; never reuse an old id
  icon: Sparkles,                   // lucide-react icon, drawn in the card's header
  label: "New: The new thing",      // one line; the card's accessible name
  title: "The new thing",           // card heading
  description: "What it does and where to set it up, in two or three short lines.",
  cta: "Open settings",             // optional; defaults to "Explore"
  isNew: true,                      // optional "New" badge in the header
  autoExpand: false,                // reserve for changes to a configured service
  onActivate: () => { /* open the feature */ },
  isVisible: () => true,            // optional runtime gate
}
```

## Behavior

[Watch it (13 s)](https://coworkosapp.com/clips/notice-deck.mp4) of the deck in the app.

- **A deck of cards:** the first visible notice sits on top, with the next two peeking out
  behind it. Each card has a colored header with the notice's icon, the title, the
  description (clamped to three lines), the action button and, on the top card, a dot for
  every notice.
- **Swiping:** drag the top card sideways. It follows the pointer and tilts (up to 8°), and
  the card behind it rises as it goes. Release past 35% of the card's width, or flick it
  faster than 0.5 px/ms, and it flies off that side to the back of the deck; otherwise it
  springs back. Swiping never dismisses. A lone card gives only a little and springs back.
- **Keyboard and dots:** with the top card focused, Right Arrow sends it to the back and
  Left Arrow brings the last card back to the top. Clicking a dot jumps to that notice. A
  polite live region announces "Notice N of M".
- **Dismissable:** the X removes a notice for good. Dismissed ids are stored in
  localStorage under `cowork.sidebarNotices.dismissed`, and a dismissed notice never comes
  back. To show a notice again, give it a new id (for example `-v2`).
- **First-show animation:** the deck slides in only when it holds a notice never shown
  before. Seen ids are stored in `cowork.sidebarNotices.seen`.
- **Reduced motion:** cards fade instead of flying, springing or sliding in.
- **Order:** notices start in array order, so put the most important one first. The swiped
  order is kept while notices appear or are dismissed.

## Current notices

| id | What it does |
| --- | --- |
| `google-search-ended-v1` | Shows after web search was moved off the removed Google provider (`retiredProviderSwitch` in the search config status, via `useRetiredSearchSwitch`, which re-checks after Search settings are saved). Its card says Google shut the API down and search now uses another provider or DuckDuckGo; **Open settings** opens Settings → AI Models → Web Search. Tracked in #914. |
| `file-deletion-disabled-v1` | Shows on non-browser hosts when the selected workspace has a stored `delete: false` permission (via `useFileDeletionDisabledWorkspace`, which re-checks when the selection changes or after File deletion settings are saved). Its card explains why commands like `rm` are refused; **Open settings** opens Settings → Security. Follow-up to #609 / #1174. |
| `meshy-3d-v1` | Announces 3D models with Meshy. Its card explains the feature and where to add the key; **Set up** opens Meshy's setup in Settings → Tools & Integrations → Connectors. See [3D Models with Meshy](meshy-3d.md). |
| `use-cases-gallery-v1` | Opens the "See how people use CoWork OS" gallery (`UseCasesGallery.tsx`) centered over the visible composer: the welcome screen or Build. Anywhere else it opens over the whole window. |
| `composer-predictions-v1` | Appears after the first usable composer prediction. Its card explains Tab acceptance and the on/off setting; **Open settings** opens Appearance settings. Hidden on hosts without the prediction API. |
