import { vi } from 'vitest';
import { provideHttpClient } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { NgxsModule, Store } from '@ngxs/store';
import { of } from 'rxjs';
import { AppConfigState, ErrorHandlerService } from '@coolms/core-angular';
import {
    AuthoringContextService, ConfirmDialogService, NativeDialogService, ToastService, UnsavedChangesService,
    VfsWriteAccessService,
} from '@coolms/ui-angular';
import { DDOC_DOCUMENT_MIME, DdocDocumentService, isEditedAsDocx, lossLines } from './ddoc-document.service';
import { DtmplEditorDialogComponent } from './dtmpl-editor-dialog.component';
import { DocumentPageSizeService } from './document-page-size.service';
import { DocumentPreviewService } from './document-preview.service';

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

const LINE = "Saving again may lose formatting until tonight's update.";

/** A Word file this editor saved before says, in one line, what another save may do. Built over stubs. */
describe('DtmplEditorDialogComponent -- a .docx last saved by this editor', () => {
    let http: HttpTestingController;

    function open(path: string, read: Record<string, unknown>): ComponentFixture<DtmplEditorDialogComponent> {
        const mimeType = path.endsWith('.ddoc') ? DDOC_DOCUMENT_MIME : 'application/octet-stream';
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule, DtmplEditorDialogComponent, NgxsModule.forRoot([AppConfigState])],
            providers: [
                { provide: DIALOG_DATA, useValue: { node: { id: 'n1', path, name: path.slice(6), mimeType, permissions: { write: true } } } },
                { provide: DialogRef, useValue: { close: vi.fn(), disableClose: false } },
                { provide: NativeDialogService, useValue: { input: () => Promise.resolve(null) } },
                { provide: ConfirmDialogService, useValue: { confirmDiscard: () => of(true) } },
                { provide: ToastService, useValue: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } },
                { provide: UnsavedChangesService, useValue: { watch: () => (): void => {} } },
                { provide: ErrorHandlerService, useValue: { humanize: () => 'refused' } },
                { provide: VfsWriteAccessService, useValue: { forNode: () => ({ writable: signal(true).asReadonly(), request: vi.fn(() => of(true)) }) } },
                { provide: AuthoringContextService, useValue: { get: () => of({ themeSlug: null, css: [], js: [], contentMaxWidth: null }) } },
                { provide: DocumentPageSizeService, useValue: {} },
                { provide: DocumentPreviewService, useValue: {} },
            ],
        });
        TestBed.overrideComponent(DtmplEditorDialogComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA] } });
        TestBed.inject(Store).reset({ appConfig: { loaded: true, config: { manifest: {} } } });
        http = TestBed.inject(HttpTestingController);
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();
        for (const req of http.match(r => r.method === 'GET' && r.urlWithParams.includes(encodeURIComponent(path)))) {
            req.flush({ sections: [], footnotes: {}, contentHash: 'v1', losses: [], ...read });
        }
        fixture.detectChanges();
        return fixture;
    }

    const note = (f: ComponentFixture<DtmplEditorDialogComponent>): HTMLElement | null =>
        (f.nativeElement as HTMLElement).querySelector('[data-test="docx-saved-here"]');

    /** An edit, saved, and the server's answer to it. */
    function save(f: ComponentFixture<DtmplEditorDialogComponent>, answer: () => void): void {
        f.componentInstance.onContentChange('<p>an edit</p>');
        f.detectChanges();
        f.componentInstance.save();
        answer();
        f.detectChanges();
    }

    afterEach(() => {
        http.match(() => true);
        TestBed.resetTestingModule();
    });

    it.each([['/docs/Offer.docx', 'part'], ['/docs/Offer.docx', 'from-part'], ['/docs/Offer.dotx', 'part']])(
        'says so when it opens: %s read from %s', (path, source) => {
            expect(note(open(path, { source }))?.textContent?.trim()).toBe(LINE);
        });

    it.each(['package', 'from-package', 'package-part-stale', undefined])('says nothing of a file read afresh (%s)', source => {
        expect(note(open('/docs/Offer.docx', { source }))).toBeNull();
    });

    it('says nothing where the file opens read-only: it is not saved again', () => {
        expect(note(open('/docs/Offer.docx', { source: 'part', readOnlyReason: 'It holds shapes.' }))).toBeNull();
    });

    it('says nothing of one of our own documents, opened or saved', () => {
        const f = open('/docs/Offer.ddoc', { source: 'part' });
        expect(note(f)).toBeNull();
        save(f, () => http.expectOne(r => r.method === 'PUT').flush({ contentHash: 'v2' }));
        expect(note(f)).toBeNull();
    });

    it('is closed by its button, and a save after that does not say it again', () => {
        const f = open('/docs/Offer.docx', { source: 'part' });
        note(f)!.querySelector('button')!.click();
        f.detectChanges();
        expect(note(f)).toBeNull();
        save(f, () => http.expectOne(r => r.method === 'PUT').flush({ contentHash: 'v2' }));
        expect(note(f)).toBeNull();
    });

    it('says so after a save of a file left open, and not after a refused one', () => {
        const f = open('/docs/Offer.docx', { source: 'package' });
        save(f, () => http.expectOne(r => r.method === 'PUT').flush({}, { status: 403, statusText: 'Forbidden' }));
        expect(note(f)).toBeNull();
        save(f, () => http.expectOne(r => r.method === 'PUT').flush({ contentHash: 'v2' }));
        expect(note(f)?.textContent?.trim()).toBe(LINE);
    });
});
