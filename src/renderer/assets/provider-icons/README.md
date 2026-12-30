# Provider logos

Each logo belongs to its company and is used only to show which provider is in use. Don't redraw, recolor or combine them. SVGs that use `currentColor` are the one-color versions, which take the text color.

| Files                          | Source                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| All SVGs except `nano-gpt.svg` | [Lobe Icons](https://github.com/lobehub/lobe-icons) 1.107.0 (`@lobehub/icons-static-svg`, MIT), without the `<title>` and size attributes |
| `nano-gpt.svg`                 | The provider icon sprite of [`@opencode-ai/ui`](https://www.npmjs.com/package/@opencode-ai/ui) 1.19.6 (MIT)                               |
| `atlara.png`                   | Picture of the GitHub organization [Atlara](https://github.com/Atlara)                                                                    |
| `atomic-chat.png`              | [AtomicBot-ai](https://github.com/AtomicBot-ai)                                                                                           |
| `bf16.png`                     | [BF16-AI](https://github.com/BF16-AI)                                                                                                     |
| `mlx.png`                      | [ml-explore](https://github.com/ml-explore)                                                                                               |
| `morse.png`                    | [trymorse](https://github.com/trymorse), with less margin                                                                                 |
| `nodecode.png`                 | [nodecode-ai](https://github.com/nodecode-ai)                                                                                             |
| `scrokroad.png`                | [Scrokroad](https://github.com/Scrokroad)                                                                                                 |
| `synthetic.png`                | [synthetic-lab](https://github.com/synthetic-lab)                                                                                         |

Hopscotch and Rapid-MLX have no logo here yet. They, custom endpoints and Mixture of Agents show a neutral icon. To add a logo, put the file here, add it to `PROVIDER_LOGOS` in `src/renderer/components/llm-provider-icons.tsx` and list its source above.
