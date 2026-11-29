/* Editing Helper — inline colour map for highlight.js output.
 *
 * Mail clients strip or ignore stylesheets, so every `class="hljs-…"` span that
 * highlight.js produces is rewritten to an inline `style="…"` before it goes
 * into the message. Colours follow highlight.js's bundled GitHub (light) theme.
 *
 * Loaded as a compose script before editor-helper.js; shares its scope.
 */

/* eslint-disable no-unused-vars */
const TEH_HLJS_STYLES = {
  // keywords
  "hljs-doctag": "color:#d73a49",
  "hljs-keyword": "color:#d73a49",
  "hljs-template-tag": "color:#d73a49",
  "hljs-template-variable": "color:#d73a49",
  "hljs-type": "color:#d73a49",
  "hljs-variable language_": "color:#d73a49",

  // titles / function and class names
  "hljs-title": "color:#6f42c1",
  "hljs-title class_": "color:#6f42c1",
  "hljs-title class_ inherited__": "color:#6f42c1",
  "hljs-title function_": "color:#6f42c1",

  // constants, attributes, numbers
  "hljs-attr": "color:#005cc5",
  "hljs-attribute": "color:#005cc5",
  "hljs-literal": "color:#005cc5",
  "hljs-meta": "color:#005cc5",
  "hljs-number": "color:#005cc5",
  "hljs-operator": "color:#005cc5",
  "hljs-variable": "color:#005cc5",
  "hljs-selector-attr": "color:#005cc5",
  "hljs-selector-class": "color:#005cc5",
  "hljs-selector-id": "color:#005cc5",

  // strings
  "hljs-regexp": "color:#032f62",
  "hljs-string": "color:#032f62",
  "hljs-meta hljs-string": "color:#032f62",

  // built-ins
  "hljs-built_in": "color:#e36209",
  "hljs-symbol": "color:#e36209",

  // comments
  "hljs-comment": "color:#6a737d",
  "hljs-code": "color:#6a737d",
  "hljs-formula": "color:#6a737d",

  // tags
  "hljs-name": "color:#22863a",
  "hljs-quote": "color:#22863a",
  "hljs-selector-tag": "color:#22863a",
  "hljs-selector-pseudo": "color:#22863a",

  "hljs-subst": "color:#24292e",
  "hljs-section": "color:#005cc5;font-weight:bold",
  "hljs-bullet": "color:#735c0f",
  "hljs-emphasis": "font-style:italic",
  "hljs-strong": "font-weight:bold",
  "hljs-addition": "color:#22863a;background-color:#f0fff4",
  "hljs-deletion": "color:#b31d28;background-color:#ffeef0",
};

/* Resolve the inline style for a highlight.js span given its class list.
 * Tries the most specific combination first (e.g. "hljs-variable language_"),
 * then falls back to the single hljs-* class. */
function tehStyleForClasses(classList) {
  const classes = Array.from(classList);
  const combined = classes.join(" ");
  if (TEH_HLJS_STYLES[combined]) {
    return TEH_HLJS_STYLES[combined];
  }
  // Try "hljs-x modifier" pairs in both orders, then single classes.
  for (const a of classes) {
    for (const b of classes) {
      if (a !== b && TEH_HLJS_STYLES[a + " " + b]) {
        return TEH_HLJS_STYLES[a + " " + b];
      }
    }
  }
  for (const c of classes) {
    if (TEH_HLJS_STYLES[c]) {
      return TEH_HLJS_STYLES[c];
    }
  }
  return "";
}
