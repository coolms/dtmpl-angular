import {
    SECTION_BREAK_ATTRIBUTE,
    SECTION_BREAK_PATTERN,
    splitDdocSections,
    type DdocPage,
    type DdocSection,
    type DdocSectionEdit,
} from '@coolms/ddoc';

/**
 * What a save sends for one section. `was` is the section's place in the version the save names, null for one whose
 * break has no number of that version: the server takes the file's section in front of the next one named if no other
 * is that one, and else what the next one named has. Without it in any section it pairs them by their place.
 */
export interface DdocSectionSent extends DdocSectionEdit {
    readonly was?: number | null;
}

const BREAKS = new RegExp(SECTION_BREAK_PATTERN.source, 'g');
const VALUE = new RegExp(`${SECTION_BREAK_ATTRIBUTE}="([^"]*)"`);

/**
 * Which section of the file each section in the editor is.
 *
 * The editor holds one text with a break between each two sections, and a break can be deleted, moved with its text or
 * copied. The file holds each section's paper, headers and footers, which the editor does not send back. Paired by
 * their place, every section behind a deleted break took the paper and headers of the one before it, and the last one's
 * were gone. So the break that ends a section carries that section's number: without the break its paper and headers go,
 * and its text is of the section after it, as in Word. The last section has no break and always stays.
 *
 * The number is that of the opening and stays in the text; a save changes only where the sections stand in the file.
 */
export class SectionPlaces {
    /** For a document that is not read yet: no break is known, and nothing is said of its sections. */
    static readonly NONE = new SectionPlaces('', new Map(), 0);

    private constructor(
        /** What the numbers of this opening start with: a break pasted from another document has a number of that one. */
        private readonly opening: string,
        /** Where the version last read or saved has the section of each number. */
        private readonly places: ReadonlyMap<number, number>,
        /** How many the document was opened with. */
        private readonly opened: number,
    ) {
    }

    static of(count: number, version: string | null): SectionPlaces {
        const opening = (version ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16);

        return new SectionPlaces(opening, new Map(Array.from({ length: count }, (_, at) => [at, at])), count);
    }

    /** The sections as one text for the editor. */
    join(sections: readonly Pick<DdocSection, 'html'>[]): string {
        return sections
            .map(({ html }, at) => (0 === at ? html : `<hr ${SECTION_BREAK_ATTRIBUTE}="${this.opening}-${at - 1}">${html}`))
            .join('');
    }

    /** That text as the sections of a save; the paper of each only when `page` is given. */
    sent(html: string, page?: DdocPage): DdocSectionSent[] {
        const sections = splitDdocSections(html, page);
        const numbers = this.numbers(html);
        if (0 === this.opened) return sections;

        const was = numbers.map((number) => (null === number ? null : this.places.get(number) ?? null));
        // The last section always stays, so with every place its own there is none more in the file.
        if (was.every((place, at) => place === at)) return sections;

        return sections.map((section, at) => ({ ...section, was: was[at] }));
    }

    /** After a save of this text: the numbers in it stand for the places in the version that save made. */
    saved(html: string): SectionPlaces {
        const numbers = this.numbers(html);
        const places = new Map<number, number>();
        numbers.forEach((number, at) => {
            if (null !== number && !places.has(number)) places.set(number, at);
        });

        return new SectionPlaces(this.opening, places, this.opened);
    }

    /** The number of each section in the text; null for one a break of this opening does not end. */
    private numbers(html: string): (number | null)[] {
        const ended = Array.from(html.matchAll(BREAKS), ([hr]) => {
            const [opening, number] = (VALUE.exec(hr)?.[1] ?? '').split('-');

            return opening === this.opening && /^\d+$/.test(number ?? '') ? Number(number) : null;
        });

        return [...ended, this.opened > 0 ? this.opened - 1 : null];
    }
}
