import { Fragment, type ReactNode } from "react";

/**
 * Renders a rich-text catalog template by interleaving the React elements the component
 * supplies at its `{param}` markers. Text stays as plain strings (React escapes it), the
 * catalog is never interpreted as HTML, and each language's template controls the order of
 * the elements. A marker never leaks its raw `{param}` text into the UI.
 */
export function renderRichTemplate(
  template: string,
  markers: Record<string, ReactNode>,
): ReactNode {
  return template.split(/(\{[A-Za-z0-9_]+\})/g).map((part, index) => {
    const marker = /^\{([A-Za-z0-9_]+)\}$/.exec(part);
    if (marker) {
      return <Fragment key={index}>{markers[marker[1]] ?? null}</Fragment>;
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}
