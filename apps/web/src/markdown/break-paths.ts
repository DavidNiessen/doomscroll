import type { Element, ElementContent, Root, RootContent } from 'hast';

/**
 * Where a path or identifier may break: after each separator, so a long
 * path wraps as `~/Library/` + `Application Support/` instead of in the
 * middle of a word.
 */
const SEPARATOR = /(?<=[/\\.])(?=.)/u;

/** A line-break opportunity that adds no characters. */
function wbr(): Element {
  return { type: 'element', tagName: 'wbr', properties: {}, children: [] };
}

/** The children of a `<code>`, with a `<wbr>` after every separator. */
function withBreaks(children: ElementContent[]): ElementContent[] {
  return children.flatMap((child): ElementContent[] => {
    if (child.type !== 'text') return [child];
    return child.value
      .split(SEPARATOR)
      .flatMap((part, index): ElementContent[] =>
        index > 0 ? [wbr(), { type: 'text', value: part }] : [{ type: 'text', value: part }],
      );
  });
}

function visit(node: Root | RootContent, inCell: boolean): void {
  if (node.type !== 'root' && node.type !== 'element') return;
  const element = node.type === 'element' ? node : null;
  const cell = inCell || element?.tagName === 'td' || element?.tagName === 'th';
  if (element?.tagName === 'code' && cell) {
    element.children = withBreaks(element.children);
    return;
  }
  for (const child of node.children) visit(child, cell);
}

/**
 * A rehype plugin that lets code in table cells wrap at path separators,
 * so tables of paths fit a phone without scrolling sideways. Copying the
 * code still gives the plain text: `<wbr>` adds no characters.
 */
export default function rehypeBreakPaths() {
  return (tree: Root): void => {
    visit(tree, false);
  };
}
