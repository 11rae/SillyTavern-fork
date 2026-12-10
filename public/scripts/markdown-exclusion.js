/**
 * Line-start marker, as in Showdown's exclusion extension. A NUL character is neither whitespace nor punctuation,
 * so a marked line can't start block syntax. markdown-exit replaces NUL characters in the input with U+FFFD
 * before this plugin runs, so every NUL left after parsing is a marker.
 */
const MARKER = '\x00';

/**
 * Builds the regex that finds lines consisting only of one of the excluded strings.
 * @param {string} exclusions Comma-separated list of strings to exclude from markdown
 * @returns {RegExp|null} Regex, or null if there is nothing to exclude
 */
function getExclusionRegex(exclusions) {
    if (!exclusions) {
        return null;
    }

    const patterns = exclusions
        .split(',')
        // Showdown blanked lines holding only spaces or tabs before matching, so such strings never matched.
        .filter((element) => element.length > 0 && !/^[ \t]+$/.test(element))
        .map((element) => element.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

    if (patterns.length === 0) {
        return null;
    }

    return new RegExp('(^|\\n)(' + patterns.join('|') + ')(?=\\n|$)', 'g');
}

/**
 * Removes the markers from tokens and their children.
 * @param {import('markdown-exit').Token[]} tokens Tokens
 */
function removeMarkers(tokens) {
    for (const token of tokens) {
        if (token.content.includes(MARKER)) {
            token.content = token.content.replaceAll(MARKER, '');
        }
        if (token.attrs) {
            for (const attr of token.attrs) {
                attr[1] = attr[1].replaceAll(MARKER, '');
            }
        }
        if (token.children) {
            removeMarkers(token.children);
        }
    }
}

/**
 * markdown-exit plugin for "non-markdown strings" (Power User settings): a line that consists only of one of them
 * can't start block syntax, so chat separators (dinkuses) such as `***` or `---` render as text instead of
 * a rule or heading. Inline formatting still applies. Port of Showdown's `markdownExclusionExt`, which put
 * a NUL character in front of those lines.
 * @param {import('markdown-exit').MarkdownExit} md markdown-exit instance
 * @param {() => string} getExclusions Returns the comma-separated strings, evaluated on every render
 */
export function markdownExclusionPlugin(md, getExclusions) {
    md.core.ruler.after('normalize', 'markdown_exclusions', (state) => {
        const regex = getExclusionRegex(getExclusions());
        if (regex) {
            state.src = state.src.replace(regex, '$1' + MARKER + '$2');
        }
    });

    md.core.ruler.push('markdown_exclusions_cleanup', (state) => {
        removeMarkers(state.tokens);
    });
}
