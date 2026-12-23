'use strict';

function addNonceToInlineResources(html, nonce) {
    if (typeof nonce !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(nonce)) {
        throw new TypeError('A valid response nonce is required.');
    }

    return html.replace(/<(script|style)\b([^>]*)>/gi, (tag, name, attributes) => {
        if (/\bnonce\s*=/.test(attributes)) return tag;
        return `<${name}${attributes} nonce="${nonce}">`;
    });
}

module.exports = { addNonceToInlineResources };
