import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DdocDocumentService, isEditedAsDocx, lossLines } from './ddoc-document.service';

/**
 * A .docx edited in place: through its own endpoints, the same document as a .ddoc, saved only
 * over the version it was read at; read afresh, it says what could not be kept editable.
 */
describe('A .docx edited in place', () => {
    it('goes by extension: .docx and .dotx through the docx endpoints, a .ddoc as before', () => {
        expect(isEditedAsDocx('/docs/Offer.docx')).toBe(true);
        expect(isEditedAsDocx('/docs/Offer.DOTX')).toBe(true);
        expect(isEditedAsDocx('/docs/Offer.ddoc')).toBe(false);
        expect(isEditedAsDocx('/docs/Offer.docx.ddoc')).toBe(false);
    });

    it('reads and saves at the docx endpoints, naming the version read', () => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        const api = TestBed.inject(DdocDocumentService);
        const http = TestBed.inject(HttpTestingController);

        api.read('/docs/Offer.docx').subscribe();
        http.expectOne('/api/v1/document/docx/content?path=%2Fdocs%2FOffer.docx').flush({ sections: [], contentHash: 'v1' });

        api.write('/docs/Offer.docx', 'v1', []).subscribe();
        const save = http.expectOne('/api/v1/document/docx/content?path=%2Fdocs%2FOffer.docx');
        expect(save.request.method).toBe('PUT');
        expect(save.request.headers.get('If-Match')).toBe('"v1"');
        save.flush({ contentHash: 'v2' });

        api.read('/docs/Notes.ddoc').subscribe();
        http.expectOne('/api/v1/document/ddoc/content?path=%2Fdocs%2FNotes.ddoc').flush({ sections: [] });
        http.verify();
    });

    it('says what was lost, highest count first, in the server\'s words for a dropped one; nothing when the part was ours', () => {
        const losses = [
            { what: 'Text box', count: 1, reason: 'a save from the editor drops it', kept: false },
            { what: 'Chart', count: 2, reason: 'kept, not editable here', kept: true },
        ];
        expect(lossLines({ source: 'from-package', losses })).toEqual([
            'Chart ×2: kept as they are, not editable here',
            'Text box: a save from the editor drops it',
        ]);
        expect(lossLines({ source: 'from-package-part-stale', losses: [{ what: 'Equation', count: 1, kept: true }] }))
            .toEqual(['Equation: kept as it is, not editable here']);
        expect(lossLines({ source: 'from-part', losses }), 'our own part: nothing was lost').toEqual([]);
        expect(lossLines({ source: 'part', losses }), 'the earlier spelling of our own part').toEqual([]);
        expect(lossLines({ source: 'from-package', losses: [] })).toEqual([]);
    });

    it('a dropped thing the server says in a whole sentence is that sentence once, with how often it was met', () => {
        const sentence = 'A paragraph indent was dropped; the text now starts at the margin.';
        expect(lossLines({ source: 'from-package', losses: [{ what: sentence, count: 1, reason: sentence, kept: false }] })).toEqual([sentence]);
        expect(lossLines({ source: 'from-package', losses: [{ what: sentence, count: 3, reason: sentence, kept: false }] })).toEqual([`${sentence} (3 times)`]);
    });
});
