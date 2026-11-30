// Preserve offsets so a declaration still points to the original line.
function blank(comment: string): string {
  return comment.replace(/[^\r\n]/g, " ");
}

export function withoutLuaComments(source: string): string {
  const tokens = /(--\[(=*)\[[\s\S]*?(?:\]\2\]|$)|--[^\r\n]*)|\[(=*)\[[\s\S]*?\]\3\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
  return source.replace(tokens, (token, comment: string | undefined) => comment ? blank(token) : token);
}

export function withoutSwiftComments(source: string): string {
  const tokens = /\/\*|\/\/[^\r\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\r\n])*"/g;
  const parts: string[] = [];
  let keptFrom = 0;
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    if (!token[0].startsWith("/")) continue;
    const start = token.index;
    if (token[0] === "/*") {
      const markers = /\/\*|\*\//g;
      markers.lastIndex = tokens.lastIndex;
      let depth = 1;
      for (let marker = markers.exec(source); marker; marker = markers.exec(source)) {
        depth += marker[0] === "/*" ? 1 : -1;
        if (depth === 0) break;
      }
      tokens.lastIndex = depth === 0 ? markers.lastIndex : source.length;
    }
    parts.push(source.slice(keptFrom, start), blank(source.slice(start, tokens.lastIndex)));
    keptFrom = tokens.lastIndex;
  }
  parts.push(source.slice(keptFrom));
  return parts.join("");
}
