# Secrets

Secrets are API keys and tokens the agent can use to call a service for you, without ever seeing them. Each one is sent only to the sites you list for it, and CoWork asks you before every request that uses one.

## Adding A Secret

**Settings > Advanced > Secrets** lists your secrets and adds new ones:

- **Name**: how you and the agent tell it apart, such as "GitHub token".
- **Value**: the key or token. It goes straight into CoWork's protected vault (encrypted with your system keychain; see [Secrets Encryption](secrets-encryption.md)) and is never shown again, not even to you.
- **Sites it may be sent to**: exact hosts, such as `api.github.com`, separated by commas. Pasting an address keeps only its host. Wildcards aren't allowed: a key for `api.github.com` is never sent to `uploads.github.com` unless you list both.

**Change sites** edits where a secret may go; its value stays. **Delete** asks once more, then removes the secret and its value for good.

## When A Task Needs One

When a task calls a service that needs a key, the agent asks for it by name and the sites it should go to:

- **A secret you already saved for those sites** is used at once; the agent gets its id, never its value. If you saved several for the same sites, it gets the one with the name it asked for, or else the one used most recently.
- **Otherwise the session shows a card**: **Add a secret for `api.example.com`?** The site comes first because it decides where the secret can go. The name the task chose comes after. Paste the key and press **Save**: it goes into the vault, limited to those sites, and the task continues. **Not now** lets the task go on without it, and the task doesn't ask again for the same sites.
- Only paste a key that is meant for the site the card names. A card is only shown in sessions you started; elsewhere (automations, bots, channel sessions) the agent is told to ask you to add it in Settings. A task can show at most three cards.

Never paste a secret into the chat itself: it would become part of the conversation the model reads.

## Using A Secret

The agent passes the secret's id to `http_request` or `web_fetch`. In the main process, CoWork:

- checks that the request goes to one of the secret's sites, and refuses it otherwise;
- asks you first, every time, even in modes that otherwise run without asking;
- adds the secret as a header (by default `Authorization: Bearer …`);
- removes the secret from the response if the service echoes it back.

The value never appears in the conversation, the session's events, tool results or logs. Shell commands can't use secrets: there is no way to keep a program from sending a value anywhere it likes.

## Implementation

- `src/electron/security/protected-credential-service.ts`: the vault (SecureSettingsRepository category `protected-credentials`), host checks, requests, audit records.
- `request_protected_credential` in `src/electron/agent/tools/registry.ts`, the card in `src/shared/protected-credential-card.ts` and `src/renderer/components/MainContent/ProtectedCredentialCard.tsx`, and the daemon's `requestProtectedCredentialCard`.
- `src/renderer/components/SecretsSettings/SecretsSettingsPanel.tsx`: Settings > Security > Secrets. Its IPC is owner-only.
