/**
 * markdown-exit plugin for Showdown-compatible image dimensions (Showdown's `parseImgDimensions`).
 *
 *   ![alt](url =WxH "title")
 *   [id]: url =WxH "title"
 *
 * W and H are digits or `*` (rendered as `auto`), followed by up to 4 unit characters,
 * e.g. `=100x80`, `=*x200`, `=100pxx80px`, `=80%x5em`. Both W and H are required.
 *
 * Rather than copying markdown-exit's `image` and `reference` rules, this wraps them:
 * the size span is blanked out with spaces of the same length (so every offset stays valid),
 * the built-in rule runs unchanged, the source is restored, and the size is attached to the result.
 * Sizes from reference definitions are kept in `env.imageSizes`, keyed by the normalized label.
 */

const SIZE_REGEX = /=([*\d]+[A-Za-z%]{0,4})x([*\d]+[A-Za-z%]{0,4})/y;

/**
 * @typedef {object} ImageSize
 * @property {number} start Start offset of the size span in the source
 * @property {number} end End offset (exclusive) of the size span in the source
 * @property {string} width Width attribute value
 * @property {string} height Height attribute value
 */

/**
 * @param {number} code Character code
 * @returns {boolean} True for a space or tab
 */
function isSpaceOrTab(code) {
    return code === 0x20 || code === 0x09;
}

/**
 * Matches a size specification at the given position.
 * @param {string} src Source text
 * @param {number} pos Position of the `=` character
 * @param {(code: number) => boolean} isTerminator Which character may follow the size
 * @returns {ImageSize|null} The matched size, or null
 */
function matchSize(src, pos, isTerminator) {
    SIZE_REGEX.lastIndex = pos;
    const match = SIZE_REGEX.exec(src);
    if (!match) {
        return null;
    }

    const end = SIZE_REGEX.lastIndex;
    if (end < src.length && !isTerminator(src.charCodeAt(end))) {
        return null;
    }

    const toAttribute = (/** @type {string} */ value) => value === '*' ? 'auto' : value;
    return { start: pos, end, width: toAttribute(match[1]), height: toAttribute(match[2]) };
}

/**
 * Returns the source with the size span replaced by spaces of the same length.
 * @param {string} src Source text
 * @param {ImageSize} size Size span
 * @returns {string} Source with the span blanked out
 */
function blankSize(src, size) {
    return src.slice(0, size.start) + ' '.repeat(size.end - size.start) + src.slice(size.end);
}

/**
 * Finds a size specification inside an inline image: `![alt](url =WxH ...)`.
 * @param {import('markdown-exit').StateInline} state Inline parser state
 * @returns {ImageSize|null} The matched size, or null
 */
function findInlineSize(state) {
    const src = state.src;
    const max = state.posMax;

    if (src.charCodeAt(state.pos) !== 0x21 /* ! */ || src.charCodeAt(state.pos + 1) !== 0x5B /* [ */) {
        return null;
    }

    const labelEnd = state.md.helpers.parseLinkLabel(state, state.pos + 1, false);
    if (labelEnd < 0 || src.charCodeAt(labelEnd + 1) !== 0x28 /* ( */) {
        return null;
    }

    let pos = labelEnd + 2;
    while (pos < max && (isSpaceOrTab(src.charCodeAt(pos)) || src.charCodeAt(pos) === 0x0A)) {
        pos++;
    }

    const destination = state.md.helpers.parseLinkDestination(src, pos, max);
    if (!destination.ok) {
        return null;
    }

    // At least one space is required between the destination and the size.
    pos = destination.pos;
    const destinationEnd = pos;
    while (pos < max && isSpaceOrTab(src.charCodeAt(pos))) {
        pos++;
    }
    if (pos === destinationEnd) {
        return null;
    }

    // Like Showdown, the title may follow the size without a space: `=100x80"title"`.
    return matchSize(src, pos, (code) => isSpaceOrTab(code) || code === 0x0A || code === 0x29 /* ) */ || code === 0x22 /* " */ || code === 0x27 /* ' */);
}

/**
 * Adds width and height attributes to an image token.
 * @param {import('markdown-exit').Token} token Image token
 * @param {{ width: string, height: string }} size Size to apply
 */
function setTokenSize(token, size) {
    token.attrSet('width', size.width);
    token.attrSet('height', size.height);
}

/**
 * Wraps the built-in inline `image` rule.
 * @param {import('markdown-exit').RuleInline} original Built-in rule
 * @returns {import('markdown-exit').RuleInline} Wrapped rule
 */
function imageWithSize(original) {
    return function (state, silent) {
        const size = findInlineSize(state);
        const src = state.src;

        let result;
        if (size) {
            state.src = blankSize(src, size);
            try {
                result = original(state, silent);
            } finally {
                state.src = src;
            }
        } else {
            result = original(state, silent);
        }

        if (!result || silent) {
            return result;
        }

        const token = state.tokens[state.tokens.length - 1];
        if (token?.type !== 'image') {
            return result;
        }

        if (size) {
            setTokenSize(token, size);
        } else if (token.meta?.label) {
            const referenceSize = state.env.imageSizes?.[token.meta.label];
            if (referenceSize) {
                setTokenSize(token, referenceSize);
            }
        }

        return result;
    };
}

// Showdown's definition syntax: the destination may be on the line after the colon.
const REFERENCE_REGEX = /[ ]{0,3}\[([^\]]+)\]:[ \t]*\n?[ \t]*(?:<[^>\n]*>|[^\s<>]+)[ \t]+/y;

/**
 * Wraps the built-in block `reference` rule.
 * @param {import('markdown-exit').RuleBlock} original Built-in rule
 * @param {(label: string) => string} normalizeReference Label normalization used for `env.references`
 * @returns {import('markdown-exit').RuleBlock} Wrapped rule
 */
function referenceWithSize(original, normalizeReference) {
    return function (state, startLine, endLine, silent) {
        const src = state.src;
        REFERENCE_REGEX.lastIndex = state.bMarks[startLine];
        const match = REFERENCE_REGEX.exec(src);
        // Like Showdown, the title may follow the size without a space: `=100x80"title"`.
        const size = match ? matchSize(src, REFERENCE_REGEX.lastIndex, (code) => isSpaceOrTab(code) || code === 0x0A || code === 0x22 /* " */ || code === 0x27 /* ' */ || code === 0x28 /* ( */) : null;

        if (!match || !size) {
            return original(state, startLine, endLine, silent);
        }

        const label = normalizeReference(match[1]);
        const isNewLabel = state.env.references?.[label] === undefined;

        let result;
        state.src = blankSize(src, size);
        try {
            result = original(state, startLine, endLine, silent);
        } finally {
            state.src = src;
        }

        // Like the built-in rule, the first definition of a label wins.
        if (result && !silent && isNewLabel && state.env.references?.[label]) {
            state.env.imageSizes ??= {};
            state.env.imageSizes[label] = { width: size.width, height: size.height };
        }

        return result;
    };
}

/**
 * Replaces a named rule with a wrapper around it, keeping its alternate chains.
 * @param {import('markdown-exit').Ruler<any>} ruler Ruler that holds the rule
 * @param {string} name Rule name
 * @param {(original: any) => any} wrap Function that wraps the original rule
 */
function wrapRule(ruler, name, wrap) {
    // Ruler has no public getter for a single rule, so read the internal list.
    const rule = /** @type {any} */ (ruler).__rules__.find((/** @type {any} */ x) => x.name === name);
    if (!rule) {
        throw new Error(`markdown-exit has no built-in "${name}" rule`);
    }
    ruler.at(name, wrap(rule.fn), { alt: rule.alt });
}

/**
 * markdown-exit plugin: Showdown-compatible `=WxH` image dimensions.
 * @param {import('markdown-exit').MarkdownExit} md markdown-exit instance
 */
export function imageSizePlugin(md) {
    wrapRule(md.inline.ruler, 'image', imageWithSize);
    wrapRule(md.block.ruler, 'reference', (original) => referenceWithSize(original, md.utils.normalizeReference));
}
