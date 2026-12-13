function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function papersWebviewHtml(options: {
  cspSource: string;
  scriptUri: string;
  styleUri: string;
  nonce: string;
}): string {
  const csp = escapeAttr(
    `default-src 'none'; style-src ${options.cspSource}; script-src 'nonce-${options.nonce}';`,
  );
  const styleUri = escapeAttr(options.styleUri);
  const scriptUri = escapeAttr(options.scriptUri);
  const nonce = escapeAttr(options.nonce);

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `  <meta http-equiv="Content-Security-Policy" content="${csp}">`,
    `  <link rel="stylesheet" href="${styleUri}">`,
    "  <title>Papers</title>",
    "</head>",
    "<body>",
    '  <div id="root"></div>',
    `  <script nonce="${nonce}" src="${scriptUri}"></script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
