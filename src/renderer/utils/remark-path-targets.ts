import { bracketPathTargets } from "./markdown-autolink";

type SyntaxNode = {
  type: string;
  children?: SyntaxNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
};
type SourceFile = { value?: unknown };
type Parser = (text: string, file: SourceFile) => SyntaxNode;

function codeRanges(node: SyntaxNode, ranges: [number, number][] = []): [number, number][] {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (node.type === "code" && start !== undefined && end !== undefined) ranges.push([start, end]);
  for (const child of node.children ?? []) codeRanges(child, ranges);
  return ranges;
}

/**
 * Lets links and pictures have spaces in their path (see `bracketPathTargets`). Only the parser
 * knows which indented lines are code, so the text is read once to find the code to leave alone.
 */
export function remarkPathTargets(this: unknown): void {
  const processor = this as { parser?: Parser };
  const parse = processor.parser;
  if (!parse) return;
  processor.parser = (text, file) => {
    const tree = parse(text, file);
    if (bracketPathTargets(text) === text) return tree;
    let fixed = "";
    let from = 0;
    for (const [start, end] of codeRanges(tree)) {
      fixed += bracketPathTargets(text.slice(from, start)) + text.slice(start, end);
      from = end;
    }
    fixed += bracketPathTargets(text.slice(from));
    if (fixed === text) return tree;
    // Later plugins look up the source of a node in the file.
    file.value = fixed;
    return parse(fixed, file);
  };
}
