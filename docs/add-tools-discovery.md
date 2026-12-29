# Add tools discovery

Settings → Tools & Integrations → Add tools lists what you can add in one place. It does not install, connect, enable, or authorize anything itself. Each entry opens the Connectors, channel, MCP Servers, Skill Store or Feature Packs page, where you finish the setup.

Without a search it shows four groups: **Needs attention** (a channel, server or pack that failed), **Apps**, **Channels** and **Added**. Skills and Feature Packs come with the app by the hundred, so they appear in the search and on their own pages. A search covers everything on this computer plus the Feature Pack registry, the Skill Store, ClawHub and the MCP registry. Entries named like the search come first, ClawHub's after your own, and entries that only mention the word last.

A label says only what the app can tell:

| Entry | Label | Read from |
| --- | --- | --- |
| App | **Account added** when an account or key is saved. Its sign-in is not tested here. | `listIntegrationMentionOptions`, `getTeamsMeetingSettings` |
| Channel | **Connected**, **Connecting**, **Not connected**, **Could not connect** or **Off** | `getGatewayChannels` |
| MCP server | The same, with the error it gave, or **Blocked by policy** | `getMCPSettings`, `getMCPStatus` |
| Skill | **On**, **Off**, what it still needs (**Needs ffmpeg**, **Only for macOS**) or **Blocked by policy** | `getSkillStatus` |
| Feature Pack | **On**, **Off**, **Could not load** or **Blocked by policy** | `listPluginPacks` |

An entry you don't have carries no label: its button says **Connect** or **Add**. The meeting recorder, PACT business agents and any app whose state could not be read offer only **Open**. The labels and the order are in `src/renderer/components/add-tools-entries.ts`, with tests in `src/renderer/components/__tests__/add-tools-entries.test.ts`.

**On** and **Connected** describe the setup, not whether a particular action will be allowed or succeed. `evaluateToolAvailability` decides that for each task, and no renderer API returns it, so the page does not claim it. Permissions and approvals stay under Security.

Registry search uses the first returned page of packs and skills, and the page shows at most 30 matches. When a source can't be read or a catalog can't be reached, the page names it and offers to try again. The Skill Store, ClawHub and Feature Pack searches set `failed` on their result for this, so "Nothing found" means that the catalog answered. The MCP registry falls back to its built-in list.
