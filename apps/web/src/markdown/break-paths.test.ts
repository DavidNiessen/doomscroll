import type { Element, ElementContent, Root } from 'hast';
import { describe, expect, it } from 'vitest';

import rehypeBreakPaths from './break-paths';

function element(tagName: string, children: ElementContent[]): Element {
  return { type: 'element', tagName, properties: {}, children };
}

function text(value: string): ElementContent {
  return { type: 'text', value };
}

/** The HTML a tree stands for, enough to compare by eye. */
function html(node: Root | ElementContent): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'root') return node.children.map((child) => html(child as Element)).join('');
  if (node.type !== 'element') return '';
  if (node.tagName === 'wbr') return '<wbr>';
  return `<${node.tagName}>${node.children.map(html).join('')}</${node.tagName}>`;
}

function run(tree: Root): string {
  rehypeBreakPaths()(tree);
  return html(tree);
}

describe('rehypeBreakPaths', () => {
  it('lets code in a table cell break after each separator', () => {
    const tree: Root = {
      type: 'root',
      children: [element('td', [element('code', [text('~/.cache/dev.niessen.doomscroll')])])],
    };
    expect(run(tree)).toBe(
      '<td><code>~/<wbr>.<wbr>cache/<wbr>dev.<wbr>niessen.<wbr>doomscroll</code></td>',
    );
  });

  it('handles Windows paths', () => {
    const tree: Root = {
      type: 'root',
      children: [element('th', [element('code', [text('%APPDATA%\\dev')])])],
    };
    expect(run(tree)).toBe('<th><code>%APPDATA%\\<wbr>dev</code></th>');
  });

  it('never adds a break after a trailing separator', () => {
    const tree: Root = {
      type: 'root',
      children: [element('td', [element('code', [text('media/')])])],
    };
    expect(run(tree)).toBe('<td><code>media/</code></td>');
  });

  it('leaves code outside tables alone', () => {
    const tree: Root = {
      type: 'root',
      children: [element('p', [element('code', [text('apps/web/src')])])],
    };
    expect(run(tree)).toBe('<p><code>apps/web/src</code></p>');
  });
});
