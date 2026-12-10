import { INCOMPLETE_IMAGE_PLACEHOLDER, MarkdownExit, markdownItEmoji, remend } from '../lib.js';
import { markdownExclusionPlugin } from './markdown-exclusion.js';
import { imageSizePlugin } from './markdown-imgsize.js';

/**
 * @typedef {object} MarkdownConverter
 * @property {(text: string) => string} makeHtml Converts markdown text to HTML
 */

/**
 * @typedef {object} MarkdownConverterOptions
 * @property {() => string} [getExclusions] Returns the comma-separated "non-markdown strings", evaluated on every call
 */

/**
 * Calls a function for every inline child token.
 * @param {import('markdown-exit').StateCore} state Core parser state
 * @param {(children: import('markdown-exit').Token[]) => void} callback Receives the children of each inline token
 */
function forEachInline(state, callback) {
    for (const blockToken of state.tokens) {
        if (blockToken.type === 'inline' && blockToken.children) {
            callback(blockToken.children);
        }
    }
}

/**
 * Returns the index of the first token after `index` that isn't empty text.
 * The emphasis rule leaves empty text tokens behind where it merges `__` markers.
 * @param {import('markdown-exit').Token[]} children Inline tokens
 * @param {number} index Index to start after
 * @returns {number} Index of the next token, or `children.length`
 */
function nextTokenIndex(children, index) {
    let i = index + 1;
    while (i < children.length && children[i].type === 'text' && children[i].content === '') {
        i++;
    }
    return i;
}

/**
 * Returns the index of the token that closes the one at `openIndex`.
 * @param {import('markdown-exit').Token[]} children Inline tokens
 * @param {number} openIndex Index of an opening token
 * @returns {number} Index of the closing token, or -1
 */
function findClosingIndex(children, openIndex) {
    const open = children[openIndex];
    const closeType = open.type.replace(/_open$/, '_close');
    return children.findIndex((token, index) => index > openIndex && token.type === closeType && token.level === open.level);
}

/**
 * Removes `_` emphasis that wraps exactly one `__` span, so `___text___` renders as `<u>text</u>`
 * like Showdown's underline (`\b___(\S[\s\S]*?)___\b`) instead of `<em><u>text</u></em>`.
 * `***text***` and `*__text__*` are not affected.
 * @param {import('markdown-exit').Token[]} children Inline tokens
 */
function removeEmphasisAroundUnderline(children) {
    // Backwards, so removing tokens doesn't shift the ones still to check.
    for (let i = children.length - 1; i >= 0; i--) {
        if (children[i].type !== 'em_open' || children[i].markup !== '_') {
            continue;
        }

        const innerOpen = nextTokenIndex(children, i);
        if (children[innerOpen]?.type !== 'strong_open' || children[innerOpen].markup !== '__') {
            continue;
        }

        const innerClose = findClosingIndex(children, innerOpen);
        const close = findClosingIndex(children, i);
        if (innerClose === -1 || close === -1 || nextTokenIndex(children, innerClose) !== close) {
            continue;
        }

        children.splice(close, 1);
        children.splice(i, 1);
    }
}

/**
 * Core rule: Showdown-compatible output tags.
 * - `__text__` renders as `<u>` (Showdown's `underline` option) instead of bold,
 *   and `___text___` as `<u>` alone instead of `<em><u>`.
 * - `~~text~~` renders as `<del>` instead of `<s>`.
 * - `...` becomes an ellipsis character (Showdown's `ellipsis` option, on by default).
 * @param {import('markdown-exit').StateCore} state Core parser state
 */
function showdownInlineRule(state) {
    forEachInline(state, (children) => {
        removeEmphasisAroundUnderline(children);
        for (const token of children) {
            if ((token.type === 'strong_open' || token.type === 'strong_close') && token.markup === '__') {
                token.tag = 'u';
            } else if (token.type === 's_open' || token.type === 's_close') {
                token.tag = 'del';
            } else if (token.type === 'text' && token.content.includes('...')) {
                token.content = token.content.replaceAll('...', '…');
            }
        }
    });
}

const OPENING_TAG_REGEX = /^<([A-Za-z][\w:-]*)(?:\s[^>]*)?>$/;

/**
 * Core rule: newlines inside an inline HTML element (from `<tag>` to the first `</tag>`)
 * stay plain newlines instead of becoming `<br>`, the same as Showdown's `hashHTMLSpans`.
 * @param {import('markdown-exit').StateCore} state Core parser state
 */
function htmlSpanBreaksRule(state) {
    forEachInline(state, (children) => {
        for (let i = 0; i < children.length; i++) {
            const tagName = children[i].type === 'html_inline' ? OPENING_TAG_REGEX.exec(children[i].content)?.[1] : null;
            if (!tagName || children[i].content.endsWith('/>')) {
                continue;
            }

            const closingTag = new RegExp(`^</${tagName}\\s*>$`);
            const end = children.findIndex((token, index) => index > i && token.type === 'html_inline' && closingTag.test(token.content));
            if (end === -1) {
                continue;
            }

            for (let j = i + 1; j < end; j++) {
                if (children[j].type === 'softbreak') {
                    children[j].type = 'text';
                    children[j].content = '\n';
                }
            }
            i = end;
        }
    });
}

/**
 * Core rule: adds the bare language name as a class on fenced code, as Showdown does (`class="js language-js"`).
 * @param {import('markdown-exit').StateCore} state Core parser state
 */
function fenceClassRule(state) {
    for (const token of state.tokens) {
        // Same language name the fence renderer uses for `language-*`; attribute values are escaped on render.
        const language = token.type === 'fence' ? state.md.utils.unescapeAll(token.info).trim().split(/\s+/)[0] : '';
        if (language) {
            token.attrJoin('class', language);
        }
    }
}

const DATA_IMAGE_REGEX = /^data:image\//i;

/**
 * Also accepts image data URLs of any type, such as SVG. markdown-exit only accepts GIF, PNG, JPEG and WebP ones;
 * Showdown left URL checks to DOMPurify, which keeps data URLs only on media elements such as `<img>`.
 * `javascript:`, `vbscript:`, `file:` and other `data:` URLs are still rejected.
 * @param {import('markdown-exit').MarkdownExit} md markdown-exit instance
 */
function allowImageDataUrls(md) {
    const validateLink = md.validateLink.bind(md);
    md.validateLink = (url) => validateLink(url) || DATA_IMAGE_REGEX.test(url.trim());
}

/**
 * Only known block-level tags start a raw HTML block. Lines that hold just a custom or inline tag
 * (`<think>`, `<span>`, `<font>`, CommonMark's HTML block type 7) stay part of the paragraph,
 * so markdown inside them still renders, as in Showdown.
 * Type 7 is the only HTML block type that cannot interrupt a paragraph, so the built-in rule
 * in silent mode identifies it without copying its list of tag names.
 * @param {import('markdown-exit').MarkdownExit} md markdown-exit instance
 */
function blockHtmlOnlyPlugin(md) {
    const rule = /** @type {any} */ (md.block.ruler).__rules__.find((/** @type {any} */ x) => x.name === 'html_block');
    if (!rule) {
        throw new Error('markdown-exit has no built-in "html_block" rule');
    }

    const original = rule.fn;
    md.block.ruler.at('html_block', function (state, startLine, endLine, silent) {
        if (!silent && !original(state, startLine, endLine, true)) {
            return false;
        }
        return original(state, startLine, endLine, silent);
    }, { alt: rule.alt });
}

/**
 * Creates the markdown-to-HTML converter used to render chat messages.
 * @param {MarkdownConverterOptions} [options] Converter options
 * @returns {MarkdownConverter} Converter
 */
export function createMarkdownConverter({ getExclusions } = {}) {
    const md = new MarkdownExit({
        html: true,
        xhtmlOut: true,
        breaks: true,
        linkify: false,
        typographer: false,
    });

    allowImageDataUrls(md);
    // No emoticon shortcuts (`:)`, `8)`, `<3`): Showdown only converted `:shortcodes:`.
    md.use(markdownItEmoji, { shortcuts: {} });
    md.use(imageSizePlugin);
    md.use(blockHtmlOnlyPlugin);
    if (getExclusions) {
        md.use(markdownExclusionPlugin, getExclusions);
    }
    md.core.ruler.after('inline', 'showdown_inline', showdownInlineRule);
    md.core.ruler.after('showdown_inline', 'html_span_breaks', htmlSpanBreaksRule);
    md.core.ruler.after('html_span_breaks', 'fence_class', fenceClassRule);

    return {
        makeHtml(text) {
            return md.render(text);
        },
    };
}

/**
 * Creates the converter for slash command output shown as HTML (`return=popup-html` and similar).
 * That output used a default Showdown converter, without the chat settings and extensions; this is its
 * CommonMark counterpart: HTML is allowed, but there are no line breaks for single newlines, no tables,
 * strikethrough, underline or emoji.
 * @returns {MarkdownConverter} Converter
 */
export function createPlainMarkdownConverter() {
    const md = new MarkdownExit('commonmark');
    allowImageDataUrls(md);

    return {
        makeHtml(text) {
            return md.render(text);
        },
    };
}

// remend's link target for an image whose URL hasn't finished streaming.
const INCOMPLETE_IMAGE = `](${INCOMPLETE_IMAGE_PLACEHOLDER})`;

/** @type {import('remend').RemendHandler} */
const dropIncompleteImage = {
    name: 'dropIncompleteImage',
    // After remend's link handler (priority 20), which adds the placeholder.
    priority: 25,
    handle: (text) => {
        if (!text.endsWith(INCOMPLETE_IMAGE)) {
            return text;
        }
        const start = text.lastIndexOf('![', text.length - INCOMPLETE_IMAGE.length);
        return start === -1 ? text : text.slice(0, start);
    },
};

/**
 * Closes markdown syntax that is still open in a partially streamed message,
 * so that half-written `**bold`, inline code, strikethrough, links or a trailing `<tag`
 * render cleanly until the rest arrives. Only use it while a message is being generated.
 * @param {string} text Partial message text
 * @returns {string} Text with open syntax closed
 */
export function completeStreamingMarkdown(text) {
    return remend(text, {
        // Show only the text of an unfinished link, instead of a placeholder URL.
        linkMode: 'text-only',
        // `$$` is not math in chat messages, so don't close it.
        katex: false,
        handlers: [dropIncompleteImage],
    });
}
