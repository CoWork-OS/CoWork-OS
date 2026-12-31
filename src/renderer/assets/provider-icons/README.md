# Provider, agent and cloud logos

Each logo belongs to its company and is used only to show which provider, agent or cloud is in use. Don't redraw, recolor or combine them. SVGs that use `currentColor` are the one-color versions, which take the text color.

| Files                         | Source                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| All SVGs not listed below     | [Lobe Icons](https://github.com/lobehub/lobe-icons) 1.107.0 (`@lobehub/icons-static-svg`, MIT), without the `<title>` and size attributes |
| `nano-gpt.svg`                | The provider icon sprite of [`@opencode-ai/ui`](https://www.npmjs.com/package/@opencode-ai/ui) 1.19.6 (MIT)                               |
| `factory-droid.svg`           | The icon Factory gave to the [ACP registry](https://github.com/agentclientprotocol/registry/tree/main/factory-droid) (Apache-2.0)         |
| `atlara.png`                  | Picture of the GitHub organization [Atlara](https://github.com/Atlara)                                                                    |
| `atomic-chat.png`             | [AtomicBot-ai](https://github.com/AtomicBot-ai)                                                                                           |
| `bf16.png`                    | [BF16-AI](https://github.com/BF16-AI)                                                                                                     |
| `mlx.png`                     | [ml-explore](https://github.com/ml-explore)                                                                                               |
| `morse.png`                   | [trymorse](https://github.com/trymorse), with less margin                                                                                 |
| `nodecode.png`                | [nodecode-ai](https://github.com/nodecode-ai)                                                                                             |
| `runpod.png`                  | [runpod](https://github.com/runpod)                                                                                                       |
| `scrokroad.png`               | [Scrokroad](https://github.com/Scrokroad)                                                                                                 |
| `shadeform.png`               | [shadeform](https://github.com/shadeform), on white                                                                                       |
| `synthetic.png`               | [synthetic-lab](https://github.com/synthetic-lab)                                                                                         |
| `trustedrouter.svg`           | [Lore-Hex/quill-router](https://github.com/Lore-Hex/quill-router), the one-color mark, without the size attributes                        |

Hopscotch and Rapid-MLX have no logo here yet. They, custom endpoints and Mixture of Agents show a neutral icon. So do agents that were added from the public registry. To add a logo, put the file here, add it to `PROVIDER_LOGOS` in `src/renderer/components/llm-provider-icons.tsx` (an agent's to `AGENT_LOGOS` in `AgentIcon.tsx`, a cloud's to `CLOUD_LOGOS` in `film-studio/primitives.tsx`) and list its source above.
