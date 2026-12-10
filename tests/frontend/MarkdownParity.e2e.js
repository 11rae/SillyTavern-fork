import { test, expect } from '@playwright/test';
import { testSetup } from './frontent-test-utils.js';

/**
 * Renders markdown in the browser with the chat converter.
 * @param {import('@playwright/test').Page} page Page
 * @param {string[]} inputs Markdown inputs
 * @param {string} [exclusions] Comma-separated non-markdown strings
 * @returns {Promise<string[]>} Rendered HTML for each input
 */
async function render(page, inputs, exclusions = '') {
    return page.evaluate(async ({ inputs, exclusions }) => {
        /** @type {import('../../public/scripts/markdown.js')} */
        const { createMarkdownConverter } = await import('./scripts/markdown.js');
        const converter = createMarkdownConverter({ getExclusions: () => exclusions });
        return inputs.map(input => converter.makeHtml(input).trim());
    }, { inputs, exclusions });
}

test.describe('Markdown (markdown-exit) Showdown parity', () => {
    test.beforeEach(testSetup.awaitST);

    test('inline formatting matches Showdown tags', async ({ page }) => {
        const [underline, strike, ellipsis, italic, emoji, emoticon] = await render(page, [
            '__under__ and **bold**',
            '~~gone~~',
            'Wait...',
            '_x_ and *y*',
            ':smile:',
            'hi :) 8) <3',
        ]);
        expect(underline).toBe('<p><u>under</u> and <strong>bold</strong></p>');
        expect(strike).toBe('<p><del>gone</del></p>');
        expect(ellipsis).toBe('<p>Wait…</p>');
        expect(italic).toBe('<p><em>x</em> and <em>y</em></p>');
        expect(emoji).toBe('<p>😄</p>');
        expect(emoticon).toBe('<p>hi :) 8) &lt;3</p>');
    });

    test('triple underscores underline without italics, as in Showdown', async ({ page }) => {
        const [underscores, asterisks, mixed, nested] = await render(page, [
            '___both___',
            '***both***',
            '*__both__*',
            '_a __b___',
        ]);
        expect(underscores).toBe('<p><u>both</u></p>');
        expect(asterisks).toBe('<p><em><strong>both</strong></em></p>');
        expect(mixed).toBe('<p><em><u>both</u></em></p>');
        expect(nested).toBe('<p><em>a <u>b</u></em></p>');
    });

    test('line breaks and custom tags', async ({ page }) => {
        const [breaks, customTag, span] = await render(page, [
            'one\ntwo',
            '<think>\n**bold** inside\n</think>',
            '<span>a\nb</span>',
        ]);
        expect(breaks).toBe('<p>one<br />\ntwo</p>');
        expect(customTag).toContain('<strong>bold</strong>');
        expect(customTag).not.toContain('<br');
        expect(span).toBe('<p><span>a\nb</span></p>');
    });

    test('fenced code gets the bare language class', async ({ page }) => {
        const [fence, unclosed] = await render(page, [
            '```js\nlet a = 1;\n```',
            '```\nstill code',
        ]);
        expect(fence).toContain('<code class="js language-js">');
        expect(unclosed).toContain('<pre><code>still code');
    });

    test('image dimensions', async ({ page }) => {
        const [inline, auto, units, titled, invalid, reference, titleAfterSize, singleQuoted, referenceTitleAfterSize, referenceParenthesized] = await render(page, [
            '![a](img.png =100x80)',
            '![a](img.png =*x200)',
            '![a](img.png =80%x5em)',
            '![a](img.png =100x80 "title")',
            '![a](img.png =100x)',
            '![a][id]\n\n[id]: img.png =10x20 "t"',
            '![a](img.png =100x80"t")',
            '![a](img.png =100x80\'t\')',
            '![a][id]\n\n[id]: img.png =10x20"t"',
            '![a][id]\n\n[id]: img.png =10x20(t)',
        ]);
        expect(inline).toBe('<p><img src="img.png" alt="a" width="100" height="80" /></p>');
        expect(auto).toContain('width="auto" height="200"');
        expect(units).toContain('width="80%" height="5em"');
        expect(titled).toContain('title="title" width="100" height="80"');
        expect(invalid).not.toContain('<img');
        expect(reference).toContain('title="t" width="10" height="20"');
        // As in Showdown, the title may follow the size without a space.
        expect(titleAfterSize).toBe('<p><img src="img.png" alt="a" title="t" width="100" height="80" /></p>');
        expect(singleQuoted).toBe('<p><img src="img.png" alt="a" title="t" width="100" height="80" /></p>');
        expect(referenceTitleAfterSize).toBe('<p><img src="img.png" alt="a" title="t" width="10" height="20" /></p>');
        expect(referenceParenthesized).toBe('<p><img src="img.png" alt="a" title="t" width="10" height="20" /></p>');
    });

    test('non-markdown strings', async ({ page }) => {
        const [excluded, separated, inParagraph, letters, inCode, ellipsis, indented] = await render(page, [
            '***',
            'a\n\n***\n\nb',
            'a\n***\nb',
            'oOo',
            '```\n***\n```',
            '...',
            '  ***',
        ], '***,oOo,...');
        expect(excluded).toBe('<p>***</p>');
        expect(separated).toBe('<p>a</p>\n<p>***</p>\n<p>b</p>');
        expect(inParagraph).toBe('<p>a<br />\n***<br />\nb</p>');
        expect(letters).toBe('<p>oOo</p>');
        expect(inCode).toBe('<pre><code>***\n</code></pre>');
        // As in Showdown, only block syntax is blocked: inline formatting still applies.
        expect(ellipsis).toBe('<p>…</p>');
        // Only lines that are exactly an excluded string.
        expect(indented).toBe('<hr />');
    });

    test('image data URLs', async ({ page }) => {
        const [svg, fileLink] = await render(page, ['![s](data:image/svg+xml;base64,AA)', '[f](file:///etc/hosts)']);
        expect(svg).toBe('<p><img src="data:image/svg+xml;base64,AA" alt="s" /></p>');
        expect(fileLink).not.toContain('<a');
    });

    test('slash command output uses plain CommonMark', async ({ page }) => {
        const results = await page.evaluate(async () => {
            /** @type {import('../../public/scripts/markdown.js')} */
            const { createPlainMarkdownConverter } = await import('./scripts/markdown.js');
            const converter = createPlainMarkdownConverter();
            return ['a\nb', '__x__', '~~x~~', '<code>x</code>'].map(input => converter.makeHtml(input).trim());
        });
        expect(results).toEqual(['<p>a\nb</p>', '<p><strong>x</strong></p>', '<p>~~x~~</p>', '<p><code>x</code></p>']);
    });

    test('quotes after an indented code fence are still wrapped', async ({ page }) => {
        const html = await page.evaluate(async () => {
            const { messageFormatting } = await import('/script.js');
            return messageFormatting('  ```\n  "in code"\n  ```\n"after"', 'Test', false, false, -1);
        });
        expect(html).toContain('<q>"after"</q>');
        expect(html).not.toContain('&lt;q&gt;');
    });

    test('quotes inside an unclosed fence in a quote or list item are not wrapped', async ({ page }) => {
        const results = await page.evaluate(async () => {
            const { messageFormatting } = await import('/script.js');
            const inputs = [
                '> ```\n> say("x")',
                '> ~~~\n> say("x")',
                '- ```\n  say("x")',
                '1. ```\n   say("x")',
                '- a\n  - b\n    ```\n    say("x")',
            ];
            // Final and streaming renders.
            return inputs.flatMap(input => [false, true].map(isStreaming => messageFormatting(input, 'Test', false, false, -1, {}, false, isStreaming)));
        });
        for (const html of results) {
            expect(html).toContain('say("x")');
            expect(html).not.toContain('&lt;q&gt;');
        }
    });

    test('streaming completion closes open syntax', async ({ page }) => {
        const results = await page.evaluate(async () => {
            /** @type {import('../../public/scripts/markdown.js')} */
            const { completeStreamingMarkdown } = await import('./scripts/markdown.js');
            return ['**bold', 'some `code', 'see [link](http://exa', 'look ![img](http://exa', 'cost $$ money'].map(completeStreamingMarkdown);
        });
        expect(results[0]).toBe('**bold**');
        expect(results[1]).toBe('some `code`');
        expect(results[2]).toBe('see link');
        expect(results[3]).toBe('look');
        expect(results[4]).toBe('cost $$ money');
    });
});
