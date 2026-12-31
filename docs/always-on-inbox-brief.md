# Always-on inbox brief

An internet-connected Node daemon can run the **Daily unread email recap** while CoWork Desktop is closed. A browser paired to that host can review and approve the exact Google Chat message. The workflow stays in the daemon profile, along with its schedule, approval and Chat receipt.

## Set up the host

1. Start a [CoWork Node daemon](vps-linux.md) on a machine that stays awake. Configure a model and a workspace there. Use the service manager to start it on boot.
2. Set up [private HTTPS access](remote-access.md#tailscale-integration) through a trusted proxy on the daemon host. Configure `COWORK_WEB_PUBLIC_ORIGIN` and `COWORK_WEB_TRUSTED_PROXY_ADDRESSES`. For example, use the HTTPS address of Tailscale Serve and trust only its loopback connection to the daemon. Leave `COWORK_WEB_ENABLED` unset to let a connected Desktop administrator turn browser access on or off. A value of `1` keeps browser access under server configuration.
3. Authorize a Google Workspace user OAuth client for Gmail read access and Google Chat, and grant the user access to the destination space. In the daemon’s private environment file, provide:

   | Variable | Value |
   | --- | --- |
   | `COWORK_IMPORT_ENV_SETTINGS` | `1` |
   | `COWORK_GOOGLE_WORKSPACE_EMAIL` | Address of the account that granted access |
   | `COWORK_GOOGLE_WORKSPACE_CLIENT_ID` | OAuth client ID |
   | `COWORK_GOOGLE_WORKSPACE_CLIENT_SECRET` | Client secret, if required by the OAuth client |
   | `COWORK_GOOGLE_WORKSPACE_REFRESH_TOKEN` | Refresh token for that user and client |
   | `COWORK_GOOGLE_WORKSPACE_SCOPES` | Granted scopes, including `https://www.googleapis.com/auth/gmail.readonly` and `https://www.googleapis.com/auth/chat.messages`, separated by spaces |

   The daemon imports the account into encrypted settings. An existing account takes precedence in merge mode. Google OAuth tokens must be issued before provisioning this host.

## Set up and review the brief

1. In Desktop **Devices**, connect to the daemon with its admin Control Plane credentials. Select the host, turn on browser access, then copy a one-use pairing link for each browser. The card reports whether the daemon owns its scheduler.
2. In the paired browser, open **Automations → Discover → Daily unread email recap**. Select the Google Workspace account, workspace, Google Chat space and schedule. Review the draft, then turn it on. **Scheduled Tasks** shows the next run on the selected host.
3. The brief sends headers and snippets from up to 10 unread inbox messages to the configured model. A Chat delivery waits in **Automations → Activity** for approval of the destination and message text. The Activity entry shows the returned Chat message ID after delivery.
4. If Google Chat accepts the request and the response is interrupted, reopen the same run in Activity. The workflow offers one follow-up review to check delivery against the original request ID. Chat returns the existing message for a repeated request with the same ID and credentials. Use the original run for recovery. A new run creates a new delivery request.

### Review one decision on another paired browser

In the paired browser, open a pending action in **Automations → Activity**, then select **Open
review link** and **Copy link**. Another browser paired with the same host can use the link to
review the host, Google Chat space, message, revision and age. Opening it does not send the
message. The link carries only identifiers, the revision digest and the request timestamp.

Links expire 24 hours after the host requested the decision. An answered, cancelled or replaced
review cannot be answered through the old link, even when a delivery retry has identical text.
Use **Activity** to inspect the current request or receipt. Expiring a link leaves a pending
approval available there.

## Acceptance

- Activate one recurrence on the Node host and fully quit CoWork Desktop. The paired browser should show one workflow run and its pending review.
- Approve from one of two paired browser sessions. Both sessions should read the same result after refresh. Replaying the decision must leave a single Chat message.
- Interrupt the provider response after it accepts a send. Approve the recovery action and verify the original request ID and one provider message receipt. A rejected review must leave the delivery untouched.
- Turn off browser access from Desktop. Existing browser sessions should be signed out and scheduled work should remain owned by the daemon.

### Repeat the isolated smoke test

On a macOS development machine with Node 24, OpenSSL, the repository dependencies, and the Playwright Chromium browser installed, run `npm run qa:always-on-inbox` from the repository root. The runner starts a temporary Electron profile, a loopback-only Node daemon, and synthetic Gmail, Google Chat, and model providers. It creates a daily recurrence, quits Desktop, and reopens the original pending approval in a paired phone-size browser after a simulated response loss. The result must show one provider message and the same receipt in both browser sessions. The recovery screenshot is written to `output/playwright/always-on-inbox/`.

With the web and daemon builds already present, `node scripts/qa/smoke-always-on-inbox.mjs --decision-only` checks the paired-browser links and receipt without launching Desktop. The disposable daemon, browser proxy and model fixture use only `127.0.0.1`.

The live pilot uses a dedicated test account, synthetic mail, a private Chat space, and a physical phone paired over the test host's private HTTPS address.
