/** What each kind the server names is called in a sentence; a kind not known here is left out of it. */
const WORDS: Readonly<Record<string, string>> = {
    tables: 'tables',
    pictures: 'pictures',
    shapes: 'shapes',
    textBoxes: 'text boxes',
    frames: 'frames',
};

/** The line a file holding things placed on the page is opened with, or null when it holds none. */
export function placedLine(kinds: readonly string[]): string | null {
    const named = kinds.flatMap(kind => (Object.hasOwn(WORDS, kind) ? [WORDS[kind]] : []));
    if (named.length === 0) return null;
    const last = named[named.length - 1];
    const list = named.length === 1 ? last : `${named.slice(0, -1).join(', ')} and ${last}`;
    return `Floating ${list} may move when you edit.`;
}

const SEEN = 'coolms.docx.placed-seen';
/** The files remembered; the oldest go first. */
const KEPT = 200;

/**
 * Whether this file is opened here for the first time, as far as its line about placed things goes; says yes once. A
 * browser that keeps nothing says yes each time.
 */
export function firstTimePlaced(id: string, store: Pick<Storage, 'getItem' | 'setItem'> | null = storeOf()): boolean {
    try {
        const read: unknown = JSON.parse(store?.getItem(SEEN) ?? '[]');
        const seen = Array.isArray(read) ? read.filter((one): one is string => typeof one === 'string') : [];
        if (seen.includes(id)) return false;
        store?.setItem(SEEN, JSON.stringify([...seen, id].slice(-KEPT)));
    } catch {
        // Nothing can be kept here, or what was kept is no list: the line is shown.
    }
    return true;
}

function storeOf(): Storage | null {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}
