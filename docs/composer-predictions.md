# Composer predictions

Composer predictions are **off by default**. You can opt in under **Settings → Appearance → Composer → Enable composer predictions**. An existing explicit choice stays in effect. Missing or unreadable preferences leave predictions off.

When enabled, finishing or reopening a supported, successfully completed conversation with an empty composer can request a suggestion after 700 ms. Opening a session can therefore incur a model charge before you type anything. The suggestion never sends itself.

Suggestions aim for one brief sentence of 3–8 words and are limited to 120 characters. The composer shows only the suggested text, without a keyboard hint.

When the first usable prediction appears, the left sidebar's notice deck gets a **Composer predictions** card explaining Tab acceptance and the setting. **Open settings** goes directly to Appearance. Dismiss the card with its X to hide it permanently. Availability, seen state, and dismissal persist locally across reloads.

- Press **Tab** to accept, then edit or send normally. Accepting never sends a message.
- Press **Escape** to dismiss, or start typing your own message. A dismissed prediction stays dismissed for that response while the composer remains mounted.
- Predictions do not replace drafts, attachments, quoted replies, or voice input, and are hidden while tasks or child agents are working or during replay.
- A prediction may be skipped. Provider failures do not block the composer.

## Selected LLM and token usage

**Generating predictions uses your selected LLM provider and consumes input and output tokens, even if you never accept or send the suggestion.** The recent conversation is sent as input; the suggested message is generated as output. Your provider's usual billing, account limits, or local inference costs apply.

Predictions use the session’s provider, or the current default provider in AI settings if the session has none. Model selection follows the session’s configured routing. A valid pinned model can take precedence. Otherwise, CoWork requests the provider’s **Cheap** profile if configured and falls back to that provider’s default model. A queued request is dropped if the provider or model changes before it starts. See [Model Providers](providers.md) for model access and routing configuration.

Turn off **Enable composer predictions** to prevent new prediction requests and cancel pending generation. Tokens already consumed before cancellation may still count toward usage. Reusing a cached prediction does not make another model request. Accepting a suggestion only fills the draft; sending that draft starts a normal follow-up with its own model usage.

## Context and request lifecycle

Generation can send the first 3,000 characters of the task prompt and up to 12 recent conversation messages, each limited to its final 3,000 characters. These can include the completion summary. It does not retrieve memories, search connected apps, expose tools, or execute tasks. Suggestions are temporary until accepted; accepted text uses the existing composer draft persistence.

External agent sessions, agent-to-agent handoff destinations and second-opinion reviewer sessions are excluded. Starting a handoff or branch review preview cancels a pending prediction. An open modal prevents a new request during the preview. Cancellation cannot recall data already sent to a provider.

The desktop IPC endpoint reads context from the task database, validates the response revision before queued work starts and after generation, and deduplicates requests with a bounded in-process cache. Only successful predictions are cached, for five minutes. Failed or empty requests can retry when the composer becomes eligible again or the chat is reopened. Cache keys include the resolved provider and model.

Generation runs one provider call at a time with at most eight queued jobs. Editing, disabling predictions, switching chats, or destroying the renderer cancels its queued work and aborts its in-flight request. Shared generation continues only while another subscriber still needs it. An aborted provider retains the concurrency slot until it settles. The request has a 15-second abort signal and a small output budget. Browser hosts without the prediction API skip the feature.

The desktop check runs against a disposable profile with synthetic sessions and a scripted provider bound to 127.0.0.1. It checks the initially disabled setting, preview cancellation, excluded sessions, opt-in and opt-out across restarts, and draft-only Tab acceptance.

```sh
npx vitest run src/electron/agent/__tests__/composer-prediction*.test.ts src/renderer/hooks/__tests__/composer-predictions.test.ts src/renderer/components/__tests__/composer-styles.test.ts src/renderer/components/sidebar/__tests__/sidebar-notices.test.tsx
npm run type-check
npm run build:electron
npm run build:react
node scripts/qa/drive-desktop.mjs scripts/qa/drive-composer-predictions.mjs --sessions=0 --theme=calm --mode=dark --size=1200x820 --shots=output/playwright/predictions
```
