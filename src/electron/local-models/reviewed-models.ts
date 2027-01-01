/**
 * What was reviewed for "Run a model on this computer": exact files with their size and SHA-256.
 * Being in this file does not offer a model. catalogue.ts offers those with a recorded pass of
 * the tool-use test. Plain data without imports at run time, because the test script reads it too.
 */
import type { PinnedFile } from "./download";
import type { ModelMemory } from "./fit";

export interface EngineBuild extends PinnedFile {
  /** The server program inside the archive. */
  program: string;
}

export interface ReviewedModel extends PinnedFile, ModelMemory {
  /** Also the file's name on this computer, so another file needs another id. */
  id: string;
  name: string;
  maker: string;
  /** One line on what it is good for. */
  summary: string;
  licence: { name: string; url: string };
  /** The page the file comes from. */
  sourceUrl: string;
  /** Options this model needs from the engine. */
  engineArgs?: readonly string[];
}

/** A build of github.com/ggml-org/llama.cpp. After a change, every model is tested again. */
export const ENGINE_VERSION = "b13865";

const engineUrl = (asset: string) =>
  `https://github.com/ggml-org/llama.cpp/releases/download/${ENGINE_VERSION}/${asset}`;

/** By platform and processor. Windows and Linux are missing until they have been tested there. */
export const ENGINE_BUILDS: Readonly<Record<string, EngineBuild | undefined>> = {
  "darwin-arm64": {
    url: engineUrl(`llama-${ENGINE_VERSION}-bin-macos-arm64.tar.gz`),
    sizeBytes: 17_997_488,
    sha256: "3c66f81d553a1727965b95798ad859924db0d38866ffb41ff2f146b4b2aee408",
    program: `llama-${ENGINE_VERSION}/llama-server`,
  },
};

const APACHE = { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" };
const MIT = { name: "MIT", url: "https://opensource.org/license/mit" };

/** A file at one commit of a repository on Hugging Face. */
const file = (repository: string, commit: string, name: string) => ({
  url: `https://huggingface.co/${repository}/resolve/${commit}/${name}`,
  sourceUrl: `https://huggingface.co/${repository}`,
});

/** The best choice first, because `recommend` takes the first that fits. So a slow one comes later. */
export const REVIEWED_MODELS: readonly ReviewedModel[] = [
  {
    id: "qwen4-35b-a3b-q4-k-m",
    name: "Qwen4 35B A3B",
    maker: "Qwen",
    summary: "The largest here, and still quick.",
    licence: APACHE,
    ...file(
      "bartowski/Qwen4-35B-A3B-GGUF",
      "beca70cfdea28322e3ed11e224848936fb0ccfc6",
      "Qwen4-35B-A3B-Q4_K_M.gguf",
    ),
    sizeBytes: 37_308_182_816,
    sha256: "e460b427a02773d2efb8f7c267460763333991ef46fb7e6db632894f7a2da3e7",
    maxContextTokens: 1_048_576,
    bytesPerContextToken: 27_522,
    overheadBytes: 186_000_000,
  },
  {
    id: "ornith-1.5-9b-q4-k-m",
    name: "Ornith 1.5 9B",
    maker: "Ornith AI",
    summary: "For everyday work, also with 16 GB of memory.",
    licence: MIT,
    ...file(
      "ornith-ai/Ornith-1.5-9B-GGUF",
      "abdd624b12ebf020b767fff532ff44fe552b28c3",
      "Ornith-1.5-9B-Q4_K_M.gguf",
    ),
    sizeBytes: 5_780_090_816,
    sha256: "70c112196e0b7023803c9762752e46d29e612a92c83f995bc3ba1ceb07e8fab6",
    maxContextTokens: 262_144,
    bytesPerContextToken: 34_816,
    overheadBytes: 172_000_000,
  },
  {
    id: "muse-glimmer-1.5-30b-int4",
    name: "Muse Glimmer 1.5 30B",
    maker: "Meta",
    summary: "Much slower to answer than the others here.",
    licence: APACHE,
    ...file(
      "meta-models/Muse-Glimmer-1.5-30B-GGUF",
      "916bf4e6737f6e99751310a7d4c569f21da516aa",
      "Muse-Glimmer-1.5-30B-INT4-Q4_K.gguf",
    ),
    sizeBytes: 15_686_273_440,
    sha256: "ded20b3bb3e98b9872a53e6e4c59b4b2e4c77d793c9559ac5c534d415addeb91",
    maxContextTokens: 1_048_576,
    bytesPerContextToken: 15_360,
    overheadBytes: 300_000_000,
  },
  {
    id: "qwen3.5-4b-q4-k-m",
    name: "Qwen3.5 4B",
    maker: "Qwen",
    summary: "The smallest, for short and simple jobs.",
    licence: APACHE,
    ...file(
      "ggml-org/Qwen3.5-4B-GGUF",
      "8d43d974efc48399cb58957ad49c8b26bf5a109c",
      "Qwen3.5-4B-Q4_K_M.gguf",
    ),
    sizeBytes: 3_032_091_584,
    sha256: "217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14",
    maxContextTokens: 262_144,
    bytesPerContextToken: 34_818,
    overheadBytes: 147_000_000,
  },
  // Did not pass, so it is not offered. It stays here with its result to be tested again.
  {
    id: "minicpm5-15b-a2.5b-q4-k-m",
    name: "MiniCPM5 15B A2.5B",
    maker: "OpenBMB",
    summary: "Quick, for everyday work.",
    licence: APACHE,
    ...file(
      "openbmb/MiniCPM5-15B-A2.5B-GGUF",
      "b88a7997e986940c7c55bb6f584ff73d2322ae66",
      "MiniCPM5-15B-A2.5B-Q4_K_M.gguf",
    ),
    sizeBytes: 9_115_883_936,
    sha256: "658e7b698a9ad0a7bd061b9a676a48c5c6acc0cf8bb98e327d6b3c8b306cf523",
    maxContextTokens: 524_288,
    bytesPerContextToken: 30_720,
    overheadBytes: 131_000_000,
    // Its maker warns that the engine's default of 0.05 makes it repeat itself.
    engineArgs: ["--min-p", "0"],
  },
];
