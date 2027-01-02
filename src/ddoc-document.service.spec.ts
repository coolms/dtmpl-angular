import { SECTION_BREAK_HTML } from '@coolms/editor-angular';
import { defaultTabStopOf, documentDefaultsOf, paragraphStylesOf } from './ddoc-document.service';
import { FileEditorRegistry } from '@coolms/ui-angular';
import { SectionPlaces } from './section-places';

import {
    DDOC_DOCUMENT_MIME,
    joinDdocSections,
    referencedFootnoteIds,
    sectionsDisagreeOnPaper,
    splitDdocSections,
    type DdocPage,
    type DdocPayload,
    type DdocSection,
} from './ddoc-document.service';

/**
 * Joining a document's sections for editing, and splitting them apart again.
 *
 * The pair has to be exact in both directions: a split that misses a break
 * merges two sections into one and the save DROPS the trailing section's
 * headers and footers, because the server matches sections by position.
 */
describe('the ddoc section join and split', () => {
    const a4: DdocPage = {
        widthTwips: 11906,
        heightTwips: 16838,
        orientation: 'portrait',
        margins: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
        preset: 'a4',
        marginPreset: 'normal',
    };

    const section = (html: string, page: DdocPage = a4): DdocSection => ({
        html,
        page,
        headers: {},
        footers: {},
    });

    /** The backend constant this must match: `DdocReader::MIME`. */
 it('is the mime the backend stamps on a .ddoc', () => {
        expect(DDOC_DOCUMENT_MIME).toBe('application/x-coolms-document+json');
    });

    /**
     * Why the registration in `app.config.ts` must be EXACT.
     *
     *  This spec cannot assert that the registration HAPPENS: importing
     * `app.config` for its side effects pulls the whole application graph into
     * the karma build and takes the entire suite from passing to zero executed
     * (see `sheet-document-editor.spec.ts`, which learned it the hard way).
     * What is testable is the property that makes the exact entry load-bearing
     * rather than tidy, pinned so nobody "simplifies" it into a fallback that
     * cannot fire.
     */
 it('cannot inherit an editor from a wildcard, so the entry must be exact', () => {
 // The resolver's ONLY fallback is the mime's first segment plus `/*`.
 expect(DDOC_DOCUMENT_MIME.split('/')[0] + '/*').toBe('application/*');
        expect(FileEditorRegistry.hasEditorForMime('application/*')).toBe(false);
 // The `+json` suffix does not reach `application/json` either.
        expect(DDOC_DOCUMENT_MIME).not.toBe('application/json');
    });

 it('joins one section to itself, with no break', () => {
        expect(joinDdocSections([section('<p>only</p>')])).toBe('<p>only</p>');
    });

 it('puts a break between two sections and takes it out again', () => {
        const joined = joinDdocSections([section('<p>one</p>'), section('<p>two</p>')]);

        expect(joined).toContain(SECTION_BREAK_HTML);
        expect(splitDdocSections(joined).map(s => s.html)).toEqual(['<p>one</p>', '<p>two</p>']);
    });

    /**
     *  The serializer writes the marker with an empty VALUE, which is not
     * the literal the join emits. A split that matched only the literal would
     * silently stop splitting the moment the content had been through the
     * editor - which is every save.
     */
 it('splits on the marker as the editor serialises it', () => {
        const asSerialised = '<p>one</p><hr data-section-break=""><p>two</p>';

        expect(splitDdocSections(asSerialised).map(s => s.html)).toEqual(['<p>one</p>', '<p>two</p>']);
    });

 it('splits every break, not only the first', () => {
        const three = '<p>a</p><hr data-section-break=""><p>b</p><hr data-section-break=""><p>c</p>';

        expect(splitDdocSections(three).length).toBe(3);
    });

    /** A document the author has emptied still has one section. */
 it('always yields at least one section', () => {
        expect(splitDdocSections('').map(s => s.html)).toEqual(['']);
    });

    /** Sends only the bodies - the merge on the server keeps the rest. */
 it('sends nothing but the html', () => {
        const [first] = splitDdocSections('<p>only</p>');

        expect(Object.keys(first)).toEqual(['html']);
    });

    /**
     *  The paper goes on EVERY section or none. The control edits the whole
     * document, so applying it to the first alone would leave an author reading
     * a status bar that describes a page the rest of the document is not on.
     */
 it('puts the paper on every section when the paper is given', () => {
        const sections = splitDdocSections(
            '<p>a</p><hr data-section-break=""><p>b</p>',
            a4,
        );

        expect(sections.length).toBe(2);
        for (const part of sections) {
            expect(part.page).toBe(a4);
        }
    });

    /**
     * The dialog only passes the paper when the author moved it - this is the
     * other half of that contract, and the one that keeps a text-only save
     * from overwriting somebody else's page setup.
     */
 it('omits the paper entirely when none is given', () => {
        for (const part of splitDdocSections('<p>a</p><hr data-section-break=""><p>b</p>')) {
            expect('page' in part).toBe(false);
        }
    });

    /**
     * The file has each section's paper and headers, and the editor sends none of them. So a save says which section of
     * the file each of its own is, once a break was deleted, moved or copied.
     */
 describe('and which section of the file each one is', () => {
        const opened = SectionPlaces.of(3, 'sha256:0a1b2c3d4e5f60718293');
        const parts = ['<p>cover</p>', '<p>table</p>', '<p>letter</p>'];
        const text = opened.join(parts.map(html => ({ html })));
        /** What a save of this text says, as `words=place`. */
        const says = (html: string, places = opened): string[] => places.sent(html)
            .map(part => `${part.html.replace(/<[^>]+>/g, '')}=${'was' in part ? part.was : 'by place'}`);
        const ends = (number: number): string => `<hr data-section-break="sha2560a1b2c3d4e-${number}">`;

        it('says nothing while every section stands where the file has it', () => {
            expect(text).toBe(parts[0] + ends(0) + parts[1] + ends(1) + parts[2]);
            expect(says(text)).toEqual(['cover=by place', 'table=by place', 'letter=by place']);
            expect(says('<p>only</p>', SectionPlaces.of(1, 'd1'))).toEqual(['only=by place']);
            expect(says('<p>only</p>', SectionPlaces.NONE), 'not read yet').toEqual(['only=by place']);
        });

        it('gives the text before a deleted break to the section after it', () => {
            expect(says(text.replace(ends(0), ''))).toEqual(['covertable=1', 'letter=2']);
            expect(says(text.replace(ends(1), ''))).toEqual(['cover=0', 'tableletter=2']);
            expect(says(parts.join(''))).toEqual(['covertableletter=2']);
        });

        it('takes a section moved or copied with its break as the one it was', () => {
            expect(says(parts[1] + ends(1) + parts[0] + ends(0) + parts[2])).toEqual(['table=1', 'cover=0', 'letter=2']);
            expect(says(parts[0] + ends(0) + text)).toEqual(['cover=0', 'cover=0', 'table=1', 'letter=2']);
        });

        it('says of a section the file does not have that it is new', () => {
            for (const strange of ['<hr data-section-break>', '<hr data-section-break="">', '<hr data-section-break="another-0">', '<hr data-section-break="0">']) {
                expect(says(`<p>a</p>${strange}${text}`), strange).toEqual(['a=null', 'cover=0', 'table=1', 'letter=2']);
            }
            expect(says('<p>a</p><hr data-section-break=""><p>b</p>', SectionPlaces.of(1, 'd1'))).toEqual(['a=null', 'b=0']);
        });

        it('names the last section also where no break has a number', () => {
            const none = text.replaceAll(/="sha[^"]*"/g, '=""');
            expect(says(none)).toEqual(['cover=null', 'table=null', 'letter=2']);
            expect(says(`${parts[0]}<hr data-section-break="">${parts[1]}${parts[2]}`), 'both deleted and one new').toEqual(['cover=null', 'tableletter=2']);
        });

        it('counts from the version a save made, the numbers in the text staying as they are', () => {
            const merged = text.replace(ends(0), '');
            const after = opened.saved(merged);
            expect(says(merged, after)).toEqual(['covertable=by place', 'letter=by place']);
            expect(says(parts.join(''), after)).toEqual(['covertableletter=1']);
            expect(says(text, after), 'a break brought back after the save: that version has no such section').toEqual(['cover=null', 'table=0', 'letter=1']);

            const copied = opened.saved(parts[0] + ends(0) + text);
            expect(says(text, copied), 'one of two copies deleted').toEqual(['cover=0', 'table=2', 'letter=3']);
        });

        it('sends the paper beside it when it is given', () => {
            expect(opened.sent(parts.join(''), a4)).toEqual([{ html: parts.join(''), page: a4, was: 2 }]);
        });
    });

 describe('and reading the footnote references out of the body', () => {
 it('finds them in document order', () => {
            expect(referencedFootnoteIds(
                '<p>a<sup data-footnote="7">7</sup></p><p>b<sup data-footnote="2">2</sup></p>',
            )).toEqual([7, 2]);
        });

        /** Two markers pointing at one note are one note. */
 it('reports an id once however many markers point at it', () => {
            expect(referencedFootnoteIds(
                '<p><sup data-footnote="3">3</sup><sup data-footnote="3">3</sup></p>',
            )).toEqual([3]);
        });

        /**
         *  OOXML reserves -1 and 0 for the separator notes, so a marker
         * naming either points at a horizontal rule rather than a note. The
         * panel must not offer one as something to edit.
         */
 it('ignores an id below one', () => {
            expect(referencedFootnoteIds('<p><sup data-footnote="0">0</sup></p>')).toEqual([]);
        });

 it('ignores a plain superscript that is not a reference', () => {
            expect(referencedFootnoteIds('<p>x<sup>2</sup></p>')).toEqual([]);
        });

        /** The shape the SERIALIZER produces, which is the one that matters. */
 it('finds a marker written by the editor', () => {
            const serialised = '<p>a<sup data-footnote="4" class="x">4</sup></p>';

            expect(referencedFootnoteIds(serialised)).toEqual([4]);
        });
    });

 describe('and telling whether the sections agree on paper', () => {
        const payload = (...sections: DdocSection[]): DdocPayload => ({
            defaults: { fontName: 'Carlito', fontSizePoints: 11 },
            paper: { sizes: [], orientations: [], margins: [] },
            sections,
            footnotes: {},
        });

 it('is false for a document with one section', () => {
            expect(sectionsDisagreeOnPaper(payload(section('<p>a</p>')))).toBe(false);
        });

 it('is false when every section is on the same paper', () => {
            expect(sectionsDisagreeOnPaper(payload(section('<p>a</p>'), section('<p>b</p>')))).toBe(false);
        });

 it('is true when a later section turns the paper round', () => {
            const landscape: DdocPage = {
                ...a4,
                widthTwips: 16838,
                heightTwips: 11906,
                orientation: 'landscape',
            };

            expect(sectionsDisagreeOnPaper(payload(section('<p>a</p>'), section('<p>b</p>', landscape)))).toBe(true);
        });

        /** A margin nobody would notice is still different paper to print on. */
 it('is true when only the margins differ', () => {
            const narrow: DdocPage = { ...a4, margins: { ...a4.margins, left: 720 }, marginPreset: null };

            expect(sectionsDisagreeOnPaper(payload(section('<p>a</p>'), section('<p>b</p>', narrow)))).toBe(true);
        });

        /**
         *  Compared on the TWIPS, never on `preset`. Two sections can both be
         * off-catalog - `preset: null` on each - and still be different paper,
         * and calling that agreement is exactly the case an author would be
         * misled by.
         */
 it('is true for two different papers that no preset names', () => {
            const one: DdocPage = { ...a4, widthTwips: 12000, preset: null };
            const two: DdocPage = { ...a4, widthTwips: 13000, preset: null };

            expect(sectionsDisagreeOnPaper(payload(section('<p>a</p>', one), section('<p>b</p>', two)))).toBe(true);
        });
    });
});

describe("a Word file's paragraph styles", () => {
    it('offers each style the read names by its id and name, and nothing without a name or an id', () => {
        expect(paragraphStylesOf({ paragraphStyles: [
            { id: 'BodyText', name: ' Body Text ', basedOn: 'Normal', inUse: true },
            { id: '', name: 'No id' },
            { id: 'NoName', name: '  ' },
        ] })).toEqual([{ id: 'BodyText', name: 'Body Text', inUse: true }]);
        expect(paragraphStylesOf({})).toEqual([]);
    });

    it("keeps each style's tab stops and which one is the default, for the editor's boxes and tabs", () => {
        expect(paragraphStylesOf({ paragraphStyles: [
            { id: 'Normal', name: 'Normal', default: true, tabs: 'left:6816 right:9000:dot' },
            { id: 'Heading1', name: 'heading 1', default: false },
            { id: 'Odd', name: 'Odd', tabs: 42 as unknown as string },
        ] })).toEqual([
            { id: 'Normal', name: 'Normal', default: true, tabs: 'left:6816 right:9000:dot' },
            { id: 'Heading1', name: 'heading 1' },
            { id: 'Odd', name: 'Odd' },
        ]);
    });

    it('hands on which styles keep a paragraph with the next one, and its lines on one page, with or without a look', () => {
        expect(paragraphStylesOf({ paragraphStyles: [
            { id: 'Heading2', name: 'heading 2', keepNext: true },
            { id: 'Quote', name: 'Quote', keepNext: false, keepLines: true },
            { id: 'Odd', name: 'Odd', keepNext: 1 as unknown as boolean, keepLines: 'yes' as unknown as boolean },
        ] })).toEqual([
            { id: 'Heading2', name: 'heading 2', keepNext: true },
            { id: 'Quote', name: 'Quote', keepLines: true },
            { id: 'Odd', name: 'Odd' },
        ]);
    });

    it('hands on how a paragraph of a style looks, whole or not at all', () => {
        const inherited = { fontFamily: { ascii: 'Arial', cs: null }, fontSize: 24, color: null, bold: true, italic: false };
        const look = { inherited, shownSpacing: 'before:240 after:120 line:240:auto', shownIndent: 'left:720', shownAlign: 'center', shownContextual: true };
        const least = { inherited, shownSpacing: 'before:0 after:0 line:240:auto' };
        const seen = (style: object): object => {
            const { id, name, ...rest } = paragraphStylesOf({ paragraphStyles: [{ id: 'Title', name: 'Title', ...style }] })[0];
            expect([id, name]).toEqual(['Title', 'Title']);
            return rest;
        };
        expect(seen(look)).toEqual(look);
        expect(seen(least), 'no indent, no alignment of its own').toEqual(least);
        expect(seen({ ...least, shownContextual: false, shownAlign: 7, shownIndent: null }), 'what is not one is left out').toEqual(least);

        expect(seen({ ...look, shownSpacing: undefined }), 'letters without their spacing').toEqual({});
        for (const odd of [null, 'bold', ['bold']]) expect(seen({ ...look, inherited: odd }), JSON.stringify(odd)).toEqual({});
    });
});

describe("a Word file's defaults, as the editor takes them", () => {
    it('reads the default tab interval in twips, and nothing that is not one', () => {
        expect(defaultTabStopOf({ defaultTabStop: 720 })).toBe(720);
        for (const value of [null, undefined, 0, -5, 1.5, 40000, '720']) {
            expect(defaultTabStopOf({ defaultTabStop: value as never }), String(value)).toBeNull();
        }
    });

    it("reads the document's own font and size, and nothing when either is missing or not one", () => {
        expect(documentDefaultsOf({ documentDefaults: { fontFamily: 'Calibri', fontSizePt: 11 } }))
            .toEqual({ fontFamily: 'Calibri', fontSizePt: 11 });
        for (const value of [null, undefined, { fontFamily: '', fontSizePt: 11 }, { fontFamily: 'Arial', fontSizePt: 0 },
            { fontFamily: 'Arial' }, { fontSizePt: 12 }]) {
            expect(documentDefaultsOf({ documentDefaults: value as never }), JSON.stringify(value)).toBeNull();
        }
    });
});
