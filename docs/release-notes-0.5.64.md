# Release Notes 0.5.64

**Build a Personal App and keep using it as your work changes.** Describe an equipment lending desk, project tracker, or receipt log in the desktop app. Try it with sample data, then install it in a workspace and add your own records.

## Personal Apps

- **Work with your records.** Link related records, switch between tables, boards, and calendars, and add formulas, charts, attachments, or one-time reminders. Displaying and editing saved records works locally, including when a model is unavailable.
- **Bring in source material.** Import supported text and PDF files individually or by folder. Review suggested fields against the source before saving. Later, refresh a saved record from a revised source and choose which fields to replace.
- **Change an app with records already in it.** Review how a field change affects existing records before applying it. If the records change during review, CoWork asks you to review again. Version history can recover original values from supported migrations and stops when recovery would overwrite a later edit.
- **Share and update templates.** Export a definition without its saved records. Install a shared template, or preview a newer template against the app you already use.

See the [Personal Apps guide](personal-apps.md) for entry points, supported conversions, and recovery limits.

## Also in 0.5.64

- **Keep track of work across sessions.** Use session tabs, see which work is running or needs you, and follow the checks and review status of pull requests that a session opened. See [Getting Started](getting-started.md).
- **Review and revise outputs.** Edit spreadsheet formatting, point at a slide element, pin comments to an image, or review and revert an individual file change from a turn. See [Spreadsheet Artifacts](spreadsheet-artifacts.md), [Presentation Artifacts](pptx-generation-and-preview.md), and the [changelog](changelog.md).
- **Use the microphone or your phone when it suits the task.** Pick the input device, capture meetings on macOS, or use live phone voice with a supported setup. See [Getting Started](getting-started.md) and [Live Phone Voice](live-phone-voice.md).
- **Provider and connector fixes.** Model prices and limits have been refreshed, including fallbacks for saved legacy IDs. Bedrock Claude thinking works across supported tool turns, and MCP Events accepts a signed webhook delivery ID that differs from the event ID. See [Models and Access](providers.md) and [MCP Events](mcp-events.md).

## Upgrade notes

- If you use an SSH tunnel, review the host key when CoWork asks you to trust a host. Verify unexpected key changes before trusting them. See the [security guide](security-guide.md).
- Personal App records are stored in the workspace's local profile. A template carries the app definition. Use the separate export when you need the records. See [Personal Apps](personal-apps.md).
- For more on what stays on the device and what a configured provider receives, see [What You Own](what-you-own.md).
