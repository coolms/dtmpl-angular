import { firstTimePlaced, placedLine } from './placed-things';

/** What a file with things placed on the page is opened with: one line, the first time. */
describe('the line about things placed on the page', () => {
    it('names what the server found, and nothing for a file without any', () => {
        expect(placedLine(['tables'])).toBe('Floating tables may move when you edit.');
        expect(placedLine(['tables', 'pictures', 'textBoxes'])).toBe('Floating tables, pictures and text boxes may move when you edit.');
        expect(placedLine([])).toBeNull();
        expect(placedLine(['somethingNew'])).toBeNull();
    });

    it('is shown once for each file', () => {
        const held = new Map<string, string>();
        const store = { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v) };
        expect([firstTimePlaced('a', store), firstTimePlaced('a', store), firstTimePlaced('b', store)]).toEqual([true, false, true]);
    });

    it('is shown where a browser keeps nothing, or something else is kept', () => {
        expect(firstTimePlaced('a', null)).toBe(true);
        expect(firstTimePlaced('a', { getItem: () => '{broken', setItem: () => undefined })).toBe(true);
        expect(firstTimePlaced('a', { getItem: () => null, setItem: () => { throw new Error('full'); } })).toBe(true);
    });
});
