/* Editing Helper — compose script.
 *
 * Runs inside the Thunderbird HTML compose editor (the message body is a
 * contenteditable document). Watches what you type and applies:
 *
 *   - "- " / "* " / "+ " at the start of a line   -> native bullet list
 *   - "1. " / "1) " at the start of a line        -> native numbered list
 *   - closing backtick of `code`                  -> <code> with an explicit
 *                                                    monospace font stack
 *   - Enter on the closing ``` of a fenced block  -> <pre> code block, syntax
 *                                                    highlighted when the opening
 *                                                    fence names a language
 *
 * Lists use Thunderbird's own editor command so they behave exactly like the
 * Format menu. Inline code and fenced blocks are generated as HTML with inline
 * styles, because mail clients ignore stylesheets and treat <tt> inconsistently.
 *
 * The compose toolbar button runs the same rules over the current selection.
 */

(() => {
  "use strict";

  const TAG = "[editing-helper]";
  const DEBUG = false;
  const log = (...args) => {
    if (DEBUG) console.debug(TAG, ...args);
  };

  const BULLET_RE = /^[-*+] $/;
  const NUMBER_RE = /^1[.)] $/;
  const LIST_LINE_RE = /^([-*+]|1[.)]) /;
  const FENCE_OPEN_RE = /^```([A-Za-z0-9_+#.-]*)$/;
  const FENCE_CLOSE_RE = /^```$/;
  const INLINE_CODE_RE = /(^|[^`])`([^`\n]*[^`\s][^`\n]*)`(?!`)/;
  const CARET_MARK_ID = "teh-caret-mark";

  // Monospace stack chosen for mail-client coverage: a native font on each
  // platform, then "Courier New" (present everywhere, and Outlook's Word
  // engine needs a named font before the generic keyword), then the generic.
  // Single quotes inside: this string is emitted inside a style="…" attribute.
  const MONO_FONT = "Menlo,Consolas,'DejaVu Sans Mono','Liberation Mono','Courier New',monospace";

  const CODE_STYLE = "font-family:" + MONO_FONT;

  const PRE_STYLE = [
    "font-family:" + MONO_FONT,
    "font-size:0.9em",
    "line-height:1.45",
    "color:#24292e",
    "background-color:#f6f8fa",
    "border:1px solid #d0d7de",
    "border-radius:6px",
    "padding:10px 12px",
    "margin:6px 0",
    "width:fit-content",
    "max-width:100%",
    "box-sizing:border-box",
    "white-space:pre-wrap",
    "overflow-x:auto",
    "word-break:normal",
  ].join(";");

  let enabled = false;
  let busy = false;

  // ------------------------------------------------------------------
  // DOM helpers
  // ------------------------------------------------------------------

  const BLOCK_DISPLAY_RE = /^(block|list-item|table|table-.*|flex|grid|flow-root)$/;

  function isBlock(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
    if (node === document.body) return true;
    return BLOCK_DISPLAY_RE.test(getComputedStyle(node).display);
  }

  function blockOf(node) {
    let n = node.nodeType === Node.TEXT_NODE ? node.parentNode : node;
    while (n && n !== document.body && !isBlock(n)) n = n.parentNode;
    return n || document.body;
  }

  function elementOf(node) {
    return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  }

  function closestOf(node, selector) {
    const el = elementOf(node);
    return el ? el.closest(selector) : null;
  }

  function normalizeText(s) {
    return s.replace(/ /g, " ");
  }

  function escapeHtml(s) {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function select(range) {
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function pointRange(node, offset) {
    const r = document.createRange();
    r.setStart(node, offset);
    r.collapse(true);
    return r;
  }

  /* Delete the contents of a range through the editor (keeps undo working). */
  function editorDelete(range) {
    if (range.collapsed) return;
    select(range);
    document.execCommand("delete");
  }

  // ------------------------------------------------------------------
  // Line model
  //
  // The compose editor stores lines either as sibling blocks (<p>, <div>)
  // or as <br>-separated runs inside one block, and often both at once.
  // collectLines() flattens the whole body into a list of "lines", each a
  // Range plus the block it lives in, so the rules can reason about text
  // regardless of the underlying structure.
  // ------------------------------------------------------------------

  function collectLines(root, out = []) {
    const children = root.childNodes;
    let segStart = 0;
    let segHasContent = false;
    let produced = 0;

    const push = (endIndex) => {
      const r = document.createRange();
      r.setStart(root, segStart);
      r.setEnd(root, endIndex);
      out.push({ range: r, block: root });
      produced++;
    };

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType === Node.ELEMENT_NODE && child.tagName === "BR") {
        push(i);
        segStart = i + 1;
        segHasContent = false;
      } else if (isBlock(child)) {
        if (segHasContent) push(i);
        collectLines(child, out);
        segStart = i + 1;
        segHasContent = false;
      } else if (child.nodeType === Node.TEXT_NODE) {
        if (child.data.length > 0) segHasContent = true;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        segHasContent = true;
      }
    }
    if (segHasContent || (produced === 0 && root !== document.body)) {
      push(children.length);
    }
    return out;
  }

  function lineText(line) {
    return normalizeText(line.range.toString());
  }

  function textNodesIn(range) {
    const root = range.commonAncestorContainer;
    const nodes = [];
    if (root.nodeType === Node.TEXT_NODE) {
      nodes.push(root);
      return nodes;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (range.intersectsNode(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    return nodes;
  }

  /* Map a character offset within a line's text to a DOM position. */
  function positionAt(line, charIndex) {
    let remaining = charIndex;
    const nodes = textNodesIn(line.range);
    for (const t of nodes) {
      if (remaining <= t.data.length) return { node: t, offset: remaining };
      remaining -= t.data.length;
    }
    return { node: line.range.endContainer, offset: line.range.endOffset };
  }

  function rangeBetween(a, b) {
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    return r;
  }

  function rangesIntersect(a, b) {
    const startVsEnd = a.compareBoundaryPoints(Range.END_TO_START, b); // a.start vs b.end
    const endVsStart = a.compareBoundaryPoints(Range.START_TO_END, b); // a.end vs b.start
    if (a.collapsed || b.collapsed) return startVsEnd <= 0 && endVsStart >= 0;
    return startVsEnd < 0 && endVsStart > 0;
  }

  function caretInfo() {
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const caret = sel.getRangeAt(0);
    if (!caret.collapsed) return null;
    const lines = collectLines(document.body);
    const idx = lines.findIndex((l) => {
      try {
        return l.range.isPointInRange(caret.startContainer, caret.startOffset);
      } catch (_e) {
        return false;
      }
    });
    if (idx < 0) return null;
    return { caret, lines, idx, line: lines[idx] };
  }

  function textBeforeCaret(info) {
    const r = info.line.range.cloneRange();
    r.setEnd(info.caret.startContainer, info.caret.startOffset);
    return normalizeText(r.toString());
  }

  function inProtectedContext(node) {
    return Boolean(closestOf(node, "pre"));
  }

  // ------------------------------------------------------------------
  // Rule: lists (native)
  // ------------------------------------------------------------------

  function listCommandFor(text) {
    if (BULLET_RE.test(text)) return "insertUnorderedList";
    if (NUMBER_RE.test(text)) return "insertOrderedList";
    return null;
  }

  function tryListAtCaret(info) {
    const before = textBeforeCaret(info);
    const cmd = listCommandFor(before);
    if (!cmd) return false;
    if (inProtectedContext(info.caret.startContainer)) return false;
    if (closestOf(info.caret.startContainer, "li")) return false;

    const marker = info.line.range.cloneRange();
    marker.setEnd(info.caret.startContainer, info.caret.startOffset);
    log("list:", cmd, JSON.stringify(before));
    editorDelete(marker);
    document.execCommand(cmd);
    return true;
  }

  // ------------------------------------------------------------------
  // Rule: inline code (<code> with explicit monospace font)
  // ------------------------------------------------------------------

  /* openRange / closeRange cover the two backtick characters, innerRange the
   * text between them. All three are live ranges so they stay valid while
   * the editor deletes the backticks. */
  function applyInlineCode(openRange, closeRange, innerRange) {
    const expected = normalizeText(innerRange.toString());
    editorDelete(closeRange);
    editorDelete(openRange);

    const after = normalizeText(innerRange.toString());
    if (after !== expected) {
      log("inline code: range drifted, aborting", JSON.stringify(expected), JSON.stringify(after));
      return false;
    }

    select(innerRange);
    document.execCommand("insertHTML", false, '<code style="' + CODE_STYLE + '">' + escapeHtml(expected) + "</code>");

    // Park the caret just after the <code> element (not inside it) and clear
    // any pending inline style so the next characters are normal text.
    const sel = document.getSelection();
    const styled = sel.focusNode ? closestOf(sel.focusNode, "code") : null;
    if (styled) {
      select(pointRange(styled.parentNode, Array.prototype.indexOf.call(styled.parentNode.childNodes, styled) + 1));
    } else {
      sel.collapseToEnd();
    }
    document.execCommand("removeFormat");
    return true;
  }

  function tryInlineCodeAtCaret(info) {
    const node = info.caret.startContainer;
    const off = info.caret.startOffset;
    if (node.nodeType !== Node.TEXT_NODE || off === 0 || node.data[off - 1] !== "`") return false;
    if (inProtectedContext(node)) return false;

    const texts = textNodesIn(info.line.range);
    const caretIdx = texts.indexOf(node);
    if (caretIdx < 0) return false;

    let found = null;
    let inner = "";
    outer: for (let i = caretIdx; i >= 0; i--) {
      const t = texts[i];
      const from = t === node ? off - 2 : t.data.length - 1;
      for (let j = from; j >= 0; j--) {
        if (t.data[j] === "`") {
          found = { node: t, index: j };
          break outer;
        }
        inner = t.data[j] + inner;
      }
    }
    if (!found) return false;
    if (!normalizeText(inner).trim()) return false; // ``, ` `, or part of ```
    if (found.index > 0 && found.node.data[found.index - 1] === "`") return false;

    const openRange = rangeBetween({ node: found.node, offset: found.index }, { node: found.node, offset: found.index + 1 });
    const closeRange = rangeBetween({ node, offset: off - 1 }, { node, offset: off });
    const innerRange = rangeBetween({ node: found.node, offset: found.index + 1 }, { node, offset: off - 1 });
    log("inline code:", JSON.stringify(inner));
    return applyInlineCode(openRange, closeRange, innerRange);
  }

  // ------------------------------------------------------------------
  // Rule: fenced code block (the only HTML we generate)
  // ------------------------------------------------------------------

  function inlineHighlightStyles(html) {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    for (const span of holder.querySelectorAll("span")) {
      const style = typeof tehStyleForClasses === "function" ? tehStyleForClasses(span.classList) : "";
      if (style) span.setAttribute("style", style);
      span.removeAttribute("class");
    }
    return holder.innerHTML;
  }

  function buildCodeBlock(code, lang) {
    let inner = null;
    if (lang && typeof hljs !== "undefined" && hljs.getLanguage(lang)) {
      try {
        inner = inlineHighlightStyles(hljs.highlight(code, { language: lang, ignoreIllegals: true }).value);
      } catch (err) {
        log("highlight failed", err);
      }
    }
    if (inner === null) inner = escapeHtml(code);
    if (inner === "") inner = "<br>";
    const langAttr = lang ? ' data-lang="' + escapeHtml(lang) + '"' : "";
    return '<pre style="' + PRE_STYLE + '"' + langAttr + "><code>" + inner + "</code></pre>";
  }

  /* Find the opening fence for the closing fence at lines[closeIdx]. */
  function findOpeningFence(lines, closeIdx) {
    const closeLine = lines[closeIdx];
    for (let i = closeIdx - 1; i >= 0; i--) {
      const line = lines[i];
      if (line.block.closest("pre")) continue;
      const m = FENCE_OPEN_RE.exec(lineText(line).trim());
      if (!m) continue;
      const sameContext = line.block === closeLine.block || line.block.parentNode === closeLine.block.parentNode;
      return sameContext ? { idx: i, lang: m[1] } : null;
    }
    return null;
  }

  function convertFence(lines, openIdx, closeIdx, lang) {
    const openLine = lines[openIdx];
    const closeLine = lines[closeIdx];
    const code = lines
      .slice(openIdx + 1, closeIdx)
      .map((l) => lineText(l))
      .join("\n");

    // Match the surrounding paragraph style for the line after the block.
    const tag = closeLine.block !== document.body && /^(P|DIV)$/.test(closeLine.block.tagName) ? closeLine.block.tagName.toLowerCase() : "div";

    const del = document.createRange();
    del.setStart(openLine.range.startContainer, openLine.range.startOffset);
    del.setEnd(closeLine.range.endContainer, closeLine.range.endOffset);
    log("fence:", lang || "(no language)", code.length, "chars");
    editorDelete(del);

    const html = buildCodeBlock(code, lang) + "<" + tag + ' id="' + CARET_MARK_ID + '"><br></' + tag + ">";
    document.execCommand("insertHTML", false, html);

    const mark = document.getElementById(CARET_MARK_ID);
    if (mark) {
      mark.removeAttribute("id");
      select(pointRange(mark, 0));
    }
    return true;
  }

  function tryFenceAtCaret(info) {
    if (inProtectedContext(info.caret.startContainer)) return false;
    if (!FENCE_CLOSE_RE.test(lineText(info.line).trim())) return false;
    const open = findOpeningFence(info.lines, info.idx);
    if (!open) return false;
    return convertFence(info.lines, open.idx, info.idx, open.lang);
  }

  // ------------------------------------------------------------------
  // Toolbar button: convert the current selection (or current line)
  // ------------------------------------------------------------------

  function selectedLineIndices(lines, target) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].block.closest("pre")) continue;
      if (rangesIntersect(lines[i].range, target)) out.push(i);
    }
    return out;
  }

  function convertSelection() {
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    // Keep our own live copy; the editor commands below replace the selection.
    const target = sel.getRangeAt(0).cloneRange();
    let changed = false;

    // 1. Fenced code blocks (top to bottom, re-scanning after each change).
    for (let guard = 0; guard < 50; guard++) {
      const lines = collectLines(document.body);
      const idxs = selectedLineIndices(lines, target);
      let done = false;
      for (const i of idxs) {
        if (!FENCE_CLOSE_RE.test(lineText(lines[i]).trim())) continue;
        const open = findOpeningFence(lines, i);
        if (!open || !idxs.includes(open.idx)) continue;
        convertFence(lines, open.idx, i, open.lang);
        changed = done = true;
        break;
      }
      if (!done) break;
    }

    // 2. Inline code, one pair at a time.
    for (let guard = 0; guard < 200; guard++) {
      const lines = collectLines(document.body);
      const idxs = selectedLineIndices(lines, target);
      let done = false;
      for (const i of idxs) {
        const text = lineText(lines[i]);
        const m = INLINE_CODE_RE.exec(text);
        if (!m) continue;
        const openAt = m.index + m[1].length;
        const closeAt = openAt + 1 + m[2].length;
        const openRange = rangeBetween(positionAt(lines[i], openAt), positionAt(lines[i], openAt + 1));
        const closeRange = rangeBetween(positionAt(lines[i], closeAt), positionAt(lines[i], closeAt + 1));
        const innerRange = rangeBetween(positionAt(lines[i], openAt + 1), positionAt(lines[i], closeAt));
        if (!applyInlineCode(openRange, closeRange, innerRange)) continue;
        changed = done = true;
        break;
      }
      if (!done) break;
    }

    // 3. Lists: consecutive marker lines become one list.
    for (let guard = 0; guard < 50; guard++) {
      const lines = collectLines(document.body);
      const idxs = selectedLineIndices(lines, target).filter((i) => !lines[i].block.closest("li"));
      let first = -1;
      for (const i of idxs) {
        if (LIST_LINE_RE.test(lineText(lines[i]))) {
          first = i;
          break;
        }
      }
      if (first < 0) break;
      const cmd = listCommandFor(LIST_LINE_RE.exec(lineText(lines[first]))[0]);
      let last = first;
      while (
        idxs.includes(last + 1) &&
        LIST_LINE_RE.test(lineText(lines[last + 1])) &&
        listCommandFor(LIST_LINE_RE.exec(lineText(lines[last + 1]))[0]) === cmd &&
        lines[last + 1].block.parentNode === lines[first].block.parentNode
      ) {
        last++;
      }
      const whole = document.createRange();
      whole.setStart(lines[first].range.startContainer, lines[first].range.startOffset);
      whole.setEnd(lines[last].range.endContainer, lines[last].range.endOffset);
      for (let i = last; i >= first; i--) {
        const len = LIST_LINE_RE.exec(lineText(lines[i]))[0].length;
        editorDelete(rangeBetween(positionAt(lines[i], 0), positionAt(lines[i], len)));
      }
      select(whole);
      document.execCommand(cmd);
      changed = true;
    }

    if (changed) {
      sel.collapseToEnd();
    }
    log("convert selection: changed =", changed);
  }

  // ------------------------------------------------------------------
  // Event wiring
  // ------------------------------------------------------------------

  function guarded(fn) {
    if (busy) return false;
    busy = true;
    try {
      return fn();
    } catch (err) {
      console.error(TAG, err);
      return false;
    } finally {
      busy = false;
    }
  }

  function onInput(event) {
    if (!enabled || busy) return;
    if (event.inputType !== "insertText" && event.inputType !== "insertCompositionText") return;
    const data = event.data;
    if (data !== " " && data !== "`") return;
    guarded(() => {
      const info = caretInfo();
      if (!info) return false;
      return data === " " ? tryListAtCaret(info) : tryInlineCodeAtCaret(info);
    });
  }

  function onKeyDown(event) {
    if (!enabled || busy) return;
    if (event.key !== "Enter" || event.isComposing) return;
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    const converted = guarded(() => {
      const info = caretInfo();
      return info ? tryFenceAtCaret(info) : false;
    });
    if (converted) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function init() {
    try {
      const resp = await browser.runtime.sendMessage({ type: "teh:get-mode" });
      if (resp && resp.isPlainText) {
        log("plain-text compose window; helper disabled");
        return;
      }
    } catch (err) {
      log("mode query failed, assuming HTML", err);
    }
    enabled = true;
    document.addEventListener("input", onInput, true);
    document.addEventListener("keydown", onKeyDown, true);
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "teh:convert-selection") {
        guarded(() => {
          convertSelection();
          return true;
        });
      }
    });
    log("ready; hljs languages:", typeof hljs !== "undefined" ? hljs.listLanguages().length : 0);
  }

  init();
})();
