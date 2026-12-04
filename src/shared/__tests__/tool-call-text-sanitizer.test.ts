import { describe, expect, it } from "vitest";
import {
  responseLooksLikeUnexecutedToolCall,
  sanitizeToolCallTextFromAssistant,
} from "../tool-call-text-sanitizer";

describe("sanitizeToolCallTextFromAssistant", () => {
  it.each(
    [
      ["```json", '{"tool":"hammer"}', "```"],
      ["~~~xml", "<parameters><tool_name>measure</tool_name></parameters>", "~~~"],
      ["````markdown", "```json", '{"id":"call_demo","tool":"demo","input":{}}', "```", "````"],
      ["```xml", '<tool_call>{"name":"demo","arguments":{}}</tool_call>'],
      ["```text", "assistant to=run_command", '{"command":"pwd"}', "```"],
    ].map((lines) => [lines.join("\n")]),
  )("preserves literal code through every cleanup pass: %s", (code) => {
    const raw = "A protocol example:\n" + code;
    expect(sanitizeToolCallTextFromAssistant(raw)).toEqual({
      text: raw,
      hadToolCallText: false,
      removedSegments: 0,
    });
  });

  it("removes a leaked call without removing a later literal example", () => {
    const code = ["```json", '{"id":"call_example","tool":"read_file","input":{}}', "```"].join(
      "\n",
    );
    const result = sanitizeToolCallTextFromAssistant(
      'Checking.\n[TOOL_CALLS][{"name":"lookup","arguments":{}}]\n' + code,
    );
    expect(result.text).toBe("Checking.\n\n" + code);
    expect(result.removedSegments).toBe(1);
  });

  it("recognizes an explicit tool-call fence and preserves its documented example", () => {
    const frame = ["```tool_call", '{"name":"read_file","arguments":{"path":"a"}}', "```"].join(
      "\n",
    );
    expect(sanitizeToolCallTextFromAssistant(frame).text).toBe("");
    const example = "Protocol example:\n" + frame;
    expect(sanitizeToolCallTextFromAssistant(example).text).toBe(example);
  });

  it("preserves inline protocol documentation next to a real tool frame", () => {
    const example = "The `<parameters>value</parameters>` field is optional.";
    const frame = '<tool_call>{"name":"search","arguments":{"q":"`code`"}}</tool_call>';
    expect(sanitizeToolCallTextFromAssistant(example + "\n" + frame).text).toBe(example);
  });

  it("removes a fenced argument payload following an actual tool recipient", () => {
    const raw = 'assistant to=run_command\n```json\n{"command":"pwd"}\n```';
    expect(sanitizeToolCallTextFromAssistant(raw).text).toBe("");
  });

  it("removes xml-style tool call markup", () => {
    const result = sanitizeToolCallTextFromAssistant(
      'Before<tool_call><tool_name>run_command</tool_name><parameters>{"command":"pwd"}</parameters></tool_call>After',
    );

    expect(result.text).toBe("BeforeAfter");
    expect(result.hadToolCallText).toBe(true);
  });

  it("suppresses plain-text run_command transcripts", () => {
    const result = sanitizeToolCallTextFromAssistant(
      'to=run_command џьjson\n{"command":"git status --short","cwd":"/tmp/repo"}\nassistant to=run_command մեկնաբանություն\n{"command":"git diff --stat","cwd":"/tmp/repo","timeout_ms":1000}',
    );

    expect(result.text).toBe("");
    expect(result.hadToolCallText).toBe(true);
    expect(result.removedSegments).toBeGreaterThan(0);
  });

  it("strips skill_list-style transcript noise before the real payload", () => {
    const result = sanitizeToolCallTextFromAssistant(
      '{}【analysis to=skill_list code:\n{"description":"Execution plan","steps":[{"id":"1","description":"Review the repo."}]}',
    );

    expect(result.text).toBe(
      '{"description":"Execution plan","steps":[{"id":"1","description":"Review the repo."}]}',
    );
    expect(result.hadToolCallText).toBe(true);
  });

  it("strips same-line skill_list transcript prefixes before the real payload", () => {
    const result = sanitizeToolCallTextFromAssistant(
      '{}【analysis to=skill_list code: {"description":"Execution plan","steps":[{"id":"1","description":"Review the repo."}]}',
    );

    expect(result.text).toBe(
      '{"description":"Execution plan","steps":[{"id":"1","description":"Review the repo."}]}',
    );
    expect(result.hadToolCallText).toBe(true);
  });

  it("strips mixed leading transcript noise after an empty object and preserves inline JSON", () => {
    const result = sanitizeToolCallTextFromAssistant(
      '{}\n【analysis to=skill_list code: {"description":"Execution plan","steps":[{"id":"1","description":"Review the repo."}]}',
    );

    expect(result.text).toBe(
      '{"description":"Execution plan","steps":[{"id":"1","description":"Review the repo."}]}',
    );
    expect(result.hadToolCallText).toBe(true);
  });

  it("keeps code indentation, nested lists and aligned spaces in a plain answer", () => {
    const answer = [
      "1. Second item",
      "   - nested bullet",
      "Line with a hard break  ",
      "next line",
      "",
      "```python",
      "def my_func(a_b):",
      "    return a_b * 2",
      "",
      "",
      "",
      "print(my_func(2))",
      "```",
      "Inner    gap",
    ].join("\n");

    const result = sanitizeToolCallTextFromAssistant(answer);

    expect(result.text).toBe(answer);
    expect(result.hadToolCallText).toBe(false);
  });

  it("closes the gaps left by removed markup without touching code or indentation", () => {
    const result = sanitizeToolCallTextFromAssistant(
      [
        'Checking  <tool_call><tool_name>run_command</tool_name><parameters>{"command":"pwd"}</parameters></tool_call>  the folder.',
        "   - nested bullet",
        "```",
        "if x:",
        "    y = 1",
        "```",
      ].join("\n"),
    );

    expect(result.text).toBe(
      ["Checking the folder.", "   - nested bullet", "```", "if x:", "    y = 1", "```"].join("\n"),
    );
    expect(result.hadToolCallText).toBe(true);
  });

  it("keeps normal prose that merely mentions commands", () => {
    const result = sanitizeToolCallTextFromAssistant(
      "I ran git status locally and the working tree is clean.",
    );

    expect(result.text).toBe("I ran git status locally and the working tree is clean.");
    expect(result.hadToolCallText).toBe(false);
  });

  it("removes inline tool json plus generic tool tags from mixed progress text", () => {
    const result = sanitizeToolCallTextFromAssistant(
      'Tackling: {"id":"call_skill_list","tool":"skill_list","input":{}} <tool name="skill_list">{}</tool>\n{"tool_name":"list_directory","arguments":"{\\"path\\":\\".\\"}"} {"description":"Assuming the goal is a publication-safe analysis","steps":[]}',
    );

    expect(result.text).toBe(
      'Tackling:\n{"description":"Assuming the goal is a publication-safe analysis","steps":[]}',
    );
    expect(result.hadToolCallText).toBe(true);
  });

  it("removes standalone namespaced tool tags", () => {
    const result = sanitizeToolCallTextFromAssistant(
      'Planner output:\n<minimax:tool_call>\ntask_list_create\ngoal: "Research"',
    );

    expect(result.text).toContain("Planner output:\n");
    expect(result.text).toContain('task_list_create\ngoal: "Research"');
    expect(result.hadToolCallText).toBe(true);
  });

  it("removes namespaced cowork tool_use tags while preserving surrounding plan text", () => {
    const result = sanitizeToolCallTextFromAssistant(
      'Bu kitap için bir inceleme planı oluşturuyorum.\n\n<cowork:tool_use name="list_files" input="{&quot;path&quot;: &quot;/Users/alex/Downloads/app/kitap&quot;}">',
    );

    expect(result.text).toBe("Bu kitap için bir inceleme planı oluşturuyorum.");
    expect(result.hadToolCallText).toBe(true);
  });

  it("detects complete and partial structured tool-call text", () => {
    expect(
      responseLooksLikeUnexecutedToolCall('I will check. search_web:0{"queries":["fixtures"]}'),
    ).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall("I will check. search_web:0", { allowPartial: true }),
    ).toBe(true);
    expect(responseLooksLikeUnexecutedToolCall("I will check. search_web:0")).toBe(false);
  });

  it("detects Hermes/Qwen tool_call blocks and Llama function tags emitted as text", () => {
    expect(
      responseLooksLikeUnexecutedToolCall(
        '<tool_call>\n{"name": "list_directory", "arguments": {"path": "."}}\n</tool_call>',
      ),
    ).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall(
        "I'll start by listing the project files.\n\n<tool_call>\n" +
          '{"name": "list_directory", "arguments": {"path": "."}}\n</tool_call>',
      ),
    ).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall('<function=list_directory>{"path": "."}</function>'),
    ).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall(
        "<tool_call>\n<function=list_directory>\n<parameter=path>\n.\n</parameter>\n</function>\n</tool_call>",
      ),
    ).toBe(true);
    expect(responseLooksLikeUnexecutedToolCall('<tool_call>\n{"na', { allowPartial: true })).toBe(
      true,
    );
    expect(responseLooksLikeUnexecutedToolCall('<tool_call>\n{"na')).toBe(false);
  });

  it("detects Llama python_tag and Mistral TOOL_CALLS calls emitted as text", () => {
    expect(
      responseLooksLikeUnexecutedToolCall(
        '<|python_tag|>{"name": "list_directory", "parameters": {"path": "."}}',
      ),
    ).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall(
        '[TOOL_CALLS][{"name": "list_directory", "arguments": {"path": "."}}]',
      ),
    ).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall('[TOOL_CALLS]list_directory[ARGS]{"path": "."}'),
    ).toBe(true);
    expect(responseLooksLikeUnexecutedToolCall("[TOOL_CALLS]", { allowPartial: true })).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall(
        'Mistral prefixes calls with `[TOOL_CALLS][{"name": "x"}]` in its output.',
      ),
    ).toBe(false);
    expect(
      responseLooksLikeUnexecutedToolCall("The [TOOL_CALLS] token marks a call in Mistral output."),
    ).toBe(false);
  });

  it("strips python_tag, TOOL_CALLS and standalone function-tag calls", () => {
    for (const markup of [
      '<|python_tag|>{"name": "list_directory", "parameters": {"path": "."}}<|eom_id|>',
      '[TOOL_CALLS][{"name": "list_directory", "arguments": {"path": "."}}]',
      '<function=list_directory>{"path": "."}</function>',
    ]) {
      const result = sanitizeToolCallTextFromAssistant(`Checking the folder.\n${markup}`);
      expect(result.text).toBe("Checking the folder.");
      expect(result.hadToolCallText).toBe(true);
    }
  });

  it("ignores tool_call and function tags in code, examples and plain prose", () => {
    expect(
      responseLooksLikeUnexecutedToolCall(
        'Qwen wraps calls in `<tool_call>{"name": "x"}</tool_call>` blocks.',
      ),
    ).toBe(false);
    expect(
      responseLooksLikeUnexecutedToolCall(
        'For example, <tool_call>{"name": "x", "arguments": {}}</tool_call> is the Hermes format.',
      ),
    ).toBe(false);
    expect(
      responseLooksLikeUnexecutedToolCall('```\n<tool_call>\n{"name": "x"}\n</tool_call>\n```'),
    ).toBe(false);
    expect(responseLooksLikeUnexecutedToolCall("Use the <function=name> syntax here.")).toBe(false);
    expect(responseLooksLikeUnexecutedToolCall("The <tool_call> tag wraps each call.")).toBe(false);
  });

  it("detects structured invoke markup but ignores code and syntax examples", () => {
    expect(responseLooksLikeUnexecutedToolCall('<invoke name="search_web">')).toBe(true);
    expect(
      responseLooksLikeUnexecutedToolCall(
        'The syntax is `<invoke name="search_web">` and it should be explained.',
      ),
    ).toBe(false);
    expect(
      responseLooksLikeUnexecutedToolCall(
        '```xml\n<invoke name="search_web"><parameter name="q">fixtures</parameter></invoke>\n```',
      ),
    ).toBe(false);
    expect(responseLooksLikeUnexecutedToolCall("For example, search_web:0{}")).toBe(false);
  });
});
