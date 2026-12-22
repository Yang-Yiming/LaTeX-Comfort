/**
 * Escapes literal text for VS Code TextMate snippet syntax outside `${...}` placeholders.
 * Backslashes and dollar signs are escaped (`\\`, `\$`) so VS Code's SnippetParser
 * emits the exact literal characters without interpreting `\\`, `\$`, `\}`, or `$vars`.
 */
export function escapeSnippetText(text: string): string {
  return text.replace(/[\\$]/g, "\\$&");
}

/**
 * Escapes literal default text placed inside a `${N:...}` VS Code snippet placeholder.
 * Escapes `\`, `$`, and `}` so closing braces cannot prematurely terminate the placeholder.
 */
export function escapeSnippetPlaceholder(text: string): string {
  return text.replace(/[\\$}]/g, "\\$&");
}
