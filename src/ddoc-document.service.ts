import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { DdocFootnoteEdits, DdocPayload, DdocSectionEdit } from '@coolms/ddoc';
import { fileWithChanges, type HostedFileAddress } from '@coolms/ui-angular';
import type { Observable } from 'rxjs';

/*
 * The `.ddoc` payload types, the four mapping functions and the section-break markup are @coolms/ddoc's: one
 * copy for every client of the format, tested where it is published. Re-exported here, so an
 * import from @coolms/dtmpl-angular keeps working.
 */
export {
    DDOC_CUSTOM_SIZE,
    DDOC_DOCUMENT_MIME,
    joinDdocSections,
    referencedFootnoteIds,
    sectionsDisagreeOnPaper,
    splitDdocSections,
} from '@coolms/ddoc';
export type {
    DdocFootnoteEdits,
    DdocMarginPreset,
    DdocMargins,
    DdocPage,
    DdocPaperCatalog,
    DdocPaperSize,
    DdocPayload,
    DdocSection,
    DdocSectionEdit,
} from '@coolms/ddoc';

/** A `.ddoc` as read: the document, and the version it was read at (null when the file has none). */
export type DdocRead = DdocPayload & { readonly contentHash?: string | null };

/** What a save or a copy answers: the version written, and how many pictures of the text are not in it. */
export interface DocumentSaved {
    readonly contentHash?: string | null;
    readonly droppedPictures?: number;
    /** The formats the text names and the document does not have, each with the places that name it. Absent: not known. */
    readonly unknownFormats?: readonly UnknownFormat[];
}

/** A format named in the text that the document has nothing for, nearly always one of the document a text was pasted from. */
export interface UnknownFormat {
    readonly id: string;
    readonly places: number;
}

/** What to say of formatting that a save left out. No number: a pasted table alone is many places. */
export const FORMATS_NOT_SAVED = 'The text is saved, but some of its formatting is not, such as small caps or the borders of a paragraph.'
    + ' This happens to text pasted from another document.';

/** Whether there is more of these than was read: a format that was not among them, or one in more places. */
export function moreFormats(now: readonly UnknownFormat[], read: readonly UnknownFormat[]): boolean {
    return now.some(({ id, places }) => places > placesOf(read, id));
}

/** What was read, as far as it still stands: a format that is gone and comes again is said again. */
export function stillRead(now: readonly UnknownFormat[], read: readonly UnknownFormat[]): UnknownFormat[] {
    return now.map(({ id, places }) => ({ id, places: Math.min(places, placesOf(read, id)) }));
}

function placesOf(formats: readonly UnknownFormat[], id: string): number {
    return formats.find((one) => one.id === id)?.places ?? 0;
}

/** What to say of pictures that did not come into the text, and of those that did not come into the file. */
export function pictureLines(notPutIn: number, notSaved: number): string[] {
    const lines: string[] = [];
    if (notPutIn > 0) {
        lines.push(notPutIn === 1
            ? 'One picture did not come in: it is only a web address, or of a kind that cannot be read here. Copy the picture by itself and paste it.'
            : `${notPutIn} pictures did not come in: they are only web addresses, or of a kind that cannot be read here. Copy each picture by itself and paste it.`);
    }
    if (notSaved > 0) {
        lines.push(notSaved === 1
            ? 'One picture was not saved: it is only an address, or not a PNG, JPEG, GIF or BMP picture.'
            : `${notSaved} pictures were not saved: they are only addresses, or not PNG, JPEG, GIF or BMP pictures.`);
    }

    return lines;
}

/** What could not be kept editable when a .docx was read afresh: kept as it came, or dropped with its reason. */
export interface DocxLoss {
    readonly what: string;
    readonly count: number;
    readonly reason?: string | null;
    readonly kept: boolean;
}

/**
 * A .docx (or .dotx) as read for editing in place: the same document as a .ddoc, where it came from, and what could
 * not be kept editable. `from-part`: our own part, verified and matching, so nothing was lost. `from-package` (no part
 * of ours) or `from-package-part-stale` (the file was changed outside since we saved it): read afresh, `losses` says
 * what. The names without `from-` are the same three, as an earlier server spelled them.
 */
export type DocxSource = 'from-part' | 'from-package' | 'from-package-part-stale' | 'part' | 'package' | 'package-part-stale';

/** A block the editor shows locked and the server puts back from its own copy: an equation, a chart... */
export interface DocxFragment {
    readonly id: string;
    readonly kind: string;
    readonly label: string;
    readonly placement: 'block' | 'inline';
    readonly removable: boolean;
}

export type DocxRead = DdocRead & {
    readonly source?: DocxSource;
    /**
     * Why the file opens read-only, in one sentence, or null: it holds something a save here would remove. The server
     * refuses a save of it with the same sentence.
     */
    readonly readOnlyReason?: string | null;
    /** The kinds of things it holds that are placed on the page: tables, pictures, shapes, textBoxes, frames. */
    readonly placed?: readonly string[];
    readonly losses?: readonly DocxLoss[];
    readonly fragments?: readonly DocxFragment[];
    /** The file's own paragraph styles (styles.xml), for the editor's style list; hidden ones only where in use. */
    readonly paragraphStyles?: readonly DocxParagraphStyle[];
    /** The document's default tab interval in twips (`w:defaultTabStop`); null where the file states none (Word's 720). */
    readonly defaultTabStop?: number | null;
    /** The document's own default font and size; null where the file does not state both. */
    readonly documentDefaults?: { readonly fontFamily: string; readonly fontSizePt: number } | null;
};

/** One of a Word file's paragraph styles: its id (what `data-style` names) and the name a person reads. */
export interface DocxParagraphStyle {
    readonly id: string;
    readonly name: string;
    readonly basedOn?: string | null;
    readonly inUse?: boolean;
    /** The style's tab stops, merged up its `basedOn` chain: `kind:pos[:leader]` tokens, as `data-tabs` spells them. */
    readonly tabs?: string;
    /** The file's default paragraph style (`w:default`), which a paragraph with no style of its own takes. */
    readonly default?: boolean;
    /** What the runs of a paragraph of the style show, in the words of `data-inherited`. */
    readonly inherited?: Readonly<Record<string, unknown>>;
    /** The spacing, indent and alignment such a paragraph shows, as `data-shown-spacing`, `-indent` and `-align` spell them. */
    readonly shownSpacing?: string;
    readonly shownIndent?: string;
    readonly shownAlign?: string;
    /** Whether it drops its space beside a neighbour of its own style. */
    readonly shownContextual?: boolean;
    /** Whether such a paragraph stays on one page with the next one, and whether its lines stay on one page. */
    readonly keepNext?: boolean;
    readonly keepLines?: boolean;
}

/** A style as the editor takes it: what the read says of it, less what was not understood. */
export type OfferedParagraphStyle = Omit<DocxParagraphStyle, 'basedOn'>;

/** The longest distance a tab stop may stand at, Word's 22 inches in twips. */
const MAX_TAB_TWIPS = 31680;

/**
 * The styles a read names that the editor can offer, in the order read: an id and a name each, and what else is said of
 * them. The look goes on whole or not at all: letters without their spacing would be a look no style has.
 */
export function paragraphStylesOf(read: Partial<DocxRead>): OfferedParagraphStyle[] {
    return (read.paragraphStyles ?? [])
        .filter(s => typeof s?.id === 'string' && s.id !== '' && typeof s.name === 'string' && s.name.trim() !== '')
        .map(s => ({
            id: s.id,
            name: s.name.trim(),
            ...(s.default === true ? { default: true } : {}),
            ...(s.inUse === true ? { inUse: true } : {}),
            // The editor reads the tokens and drops one it does not know; anything but text is no stops at all.
            ...(typeof s.tabs === 'string' && s.tabs.trim() !== '' ? { tabs: s.tabs } : {}),
            // Said only where it is so, and of no weight for the look: it goes on by itself.
            ...(s.keepNext === true ? { keepNext: true } : {}),
            ...(s.keepLines === true ? { keepLines: true } : {}),
            ...lookOf(s),
        }));
}

/** How a paragraph of the style looks, for a read that says it; one from before the server did says nothing. */
function lookOf(style: DocxParagraphStyle): Partial<OfferedParagraphStyle> {
    const { inherited, shownSpacing, shownIndent, shownAlign } = style;
    if (typeof inherited !== 'object' || inherited === null || Array.isArray(inherited) || typeof shownSpacing !== 'string') return {};
    return {
        inherited,
        shownSpacing,
        ...(typeof shownIndent === 'string' ? { shownIndent } : {}),
        ...(typeof shownAlign === 'string' ? { shownAlign } : {}),
        ...(style.shownContextual === true ? { shownContextual: true } : {}),
    };
}

/** The document's default tab interval in twips, as the editor takes it; null for anything that is not one. */
export function defaultTabStopOf(read: Partial<DocxRead>): number | null {
    const value = read.defaultTabStop;
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_TAB_TWIPS ? value : null;
}

/** The document's own default font and size, as the editor takes them; null unless both are stated. */
export function documentDefaultsOf(read: Partial<DocxRead>): { fontFamily: string; fontSizePt: number } | null {
    const value = read.documentDefaults;
    if (value === null || value === undefined) return null;
    const { fontFamily, fontSizePt } = value;
    return typeof fontFamily === 'string' && fontFamily.trim() !== '' && typeof fontSizePt === 'number'
        && Number.isFinite(fontSizePt) && fontSizePt > 0 ? { fontFamily: fontFamily.trim(), fontSizePt } : null;
}

/** Whether the read came from our own verified part, whichever spelling the server used. */
export function readFromOwnPart(source: DocxSource | undefined): boolean {
    return source === 'from-part' || source === 'part';
}

/** A Word document and a Word template as the file store types them: the two kinds edited in place. */
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const DOTX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.template';

/** The files edited in place through the .docx endpoints, by extension: an Office document and its template. */
export function isEditedAsDocx(path: string): boolean {
    return /\.(docx|dotx)$/i.test(path);
}

/**
 * Whether the server makes a file, a PDF or a copy out of what stands in the editor. Not of a Word file: its endpoints
 * answer the content alone, so nothing that needs the others is offered for one.
 */
export function canLeaveTheEditor(path: string): boolean {
    return !isEditedAsDocx(path);
}

/**
 * The read's losses as lines a person reads, highest count first: the server's label, its count after a
 * multiplication sign when more than one, then "kept as they are, not editable here", or for a dropped one the
 * server's own words ("Text box: a save from the editor drops it"). `what` is the server's label
 * for one such thing. Empty when nothing was lost, or when the part was ours.
 * A dropped one whose label is a whole sentence (it ends with a period) is that sentence alone, with how many times
 * it was met when more than once.
 */
export function lossLines(read: Pick<DocxRead, 'source' | 'losses'>): string[] {
    if (readFromOwnPart(read.source) || !read.losses?.length) return [];
    return [...read.losses]
        .sort((a, b) => b.count - a.count)
        .map(l => {
            if (!l.kept && l.what.trimEnd().endsWith('.')) {
                return l.count === 1 ? l.what : `${l.what} (${l.count} times)`;
            }
            const what = l.count === 1 ? l.what : `${l.what} ×${l.count}`;
            return l.kept
                ? `${what}: kept as ${l.count === 1 ? 'it is' : 'they are'}, not editable here`
                : `${what}: ${l.reason?.trim() || 'a save from the editor drops it'}`;
        });
}

/**
 * The `.ddoc` editing endpoints.
 *
 * ## Why a `.ddoc` does not use the VFS content endpoint
 *
 * A `.dtmpl` needs no service of its own: its stored form IS a fragment of
 * HTML, so `GET /vfs/files/content` hands the editor exactly what it edits. A
 * `.ddoc` is the document MODEL, and the projection between the two - the
 * mapper chain, the style ids, twips - lives in PHP. Fetching the JSON here
 * would mean writing that chain a second time in TypeScript and then keeping
 * two implementations agreeing about `w:ilvl`.
 *
 *  **The save sends every section, and only the bodies.** The page setup,
 * the headers, the footers and the footnote bodies are left out on purpose:
 * the server merges what arrives over the STORED document, so anything the
 * editor does not mention keeps whatever the file said. Sending a partial copy
 * of them would be the one way to lose them.
 */
@Injectable({ providedIn: 'root' })
export class DdocDocumentService {
    private readonly http = inject(HttpClient);

    /**
     * The document and the version it is at, from one read: the version every save of it names. The file is known by its
     * path, or by the addresses a page names for one that has no path among the person's own (one somebody shared).
     */
    read(file: string | HostedFileAddress): Observable<DocxRead> {
        return this.http.get<DocxRead>(typeof file === 'string' ? this.url('content', file) : file.open);
    }

    /**
     * The edits merged over the stored document, only if it is still at `version` (If-Match): a newer version is
     * refused (412), a document gone is not made again (404).
     */
    write(
        file: string | HostedFileAddress,
        version: string,
        sections: readonly DdocSectionEdit[],
        footnotes?: DdocFootnoteEdits,
    ): Observable<DocumentSaved> {
        return this.http.put<DocumentSaved>(
            typeof file === 'string' ? this.url('content', file) : file.save,
            this.payload(sections, footnotes),
            { headers: this.ifMatch(version) },
        );
    }

    /** The document as it was at `version` with the edits merged in, as a file; nothing is written. Only of a file with addresses. */
    withChanges(
        address: HostedFileAddress,
        version: string,
        sections: readonly DdocSectionEdit[],
        footnotes?: DdocFootnoteEdits,
    ): Promise<Blob> {
        return fileWithChanges(this.http, address, version, this.payload(sections, footnotes));
    }

    /**
     * The edits saved as a NEW document at `path`, composed by the server from `from` AS IT WAS AT `version` - so no
     * edit made since is merged in. Never over a file: a name taken answers 409; the original gone, 404; that version
     * no longer kept, 410.
     */
    copy(
        path: string,
        from: string,
        version: string,
        sections: readonly DdocSectionEdit[],
        footnotes?: DdocFootnoteEdits,
    ): Observable<DocumentSaved & { path?: string }> {
        return this.http.post<DocumentSaved & { path?: string }>(
            `${this.url('copy', path)}&from=${encodeURIComponent(from)}`,
            this.payload(sections, footnotes),
            { headers: this.ifMatch(version) },
        );
    }

    /**
     * The document as a PDF, rendered from what is on screen.
     *
     * Nothing is saved: the server merges in memory. What an author previews is
     * what a save-then-download would produce, because it is the same merge.
     */
    render(
        path: string,
        sections: readonly DdocSectionEdit[],
        footnotes?: DdocFootnoteEdits,
    ): Observable<Blob> {
        return this.http.post(
            this.url('preview', path),
            this.payload(sections, footnotes),
            { responseType: 'blob' },
        );
    }

    download(
        path: string,
        sections: readonly DdocSectionEdit[],
        format: 'docx' | 'pdf',
        footnotes?: DdocFootnoteEdits,
    ): Observable<Blob> {
        return this.http.post(
            `${this.url('download', path)}&format=${format}`,
            this.payload(sections, footnotes),
            { responseType: 'blob' },
        );
    }

    /**
     *  `footnotes` is OMITTED when there is nothing to say, never sent as an
     * empty object. `{}` is a payload that mentions the notes and changes none
     * - the same outcome today, but only by accident of the merge rules, while
     * the rule the seam states is that an ABSENT key is unchanged. Saying
     * nothing is the shape that cannot be misread later.
     */
    private payload(
        sections: readonly DdocSectionEdit[],
        footnotes?: DdocFootnoteEdits,
    ): Record<string, unknown> {
        return undefined === footnotes || 0 === Object.keys(footnotes).length
            ? { sections }
            : { sections, footnotes };
    }

    private ifMatch(version: string): HttpHeaders {
        return new HttpHeaders({ 'If-Match': `"${version}"` });
    }

    /**
     * A .docx or .dotx is edited in place through its own endpoints, which answer the same document and take the same
     * save (with If-Match: a save without it is refused, 428), plus where the read came from and what was lost.
     */
    private url(action: string, path: string): string {
        const format = isEditedAsDocx(path) ? 'docx' : 'ddoc';
        return `/api/v1/document/${format}/${action}?path=${encodeURIComponent(path)}`;
    }
}
