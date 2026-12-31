import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { NO_ERRORS_SCHEMA, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA } from '@angular/cdk/dialog';
import { NgxsModule, Store } from '@ngxs/store';
import { of } from 'rxjs';
import { AppConfigState, ErrorHandlerService } from '@coolms/core-angular';
import {
    AuthoringContextService, ConfirmDialogService, EDITOR_HOST, EDITOR_PLACES, HostedSaveRefused, NativeDialogService, ToastService,
    UnsavedChangesService, VfsWriteAccessService, type HostedEditor, type HostedFileAddress, type TextPlace,
} from '@coolms/ui-angular';
import type { ContentAdapter } from '@coolms/editor-angular';
import { DTMPL_CONTENT_ADAPTER } from './dtmpl-content-adapter';
import { DtmplEditorDialogComponent } from './dtmpl-editor-dialog.component';
import { DocumentPageSizeService } from './document-page-size.service';
import { DocumentPreviewService } from './document-preview.service';

/**
 * Drawn in a host page, the document editor draws no Close, fullscreen or Save of its own: it tells the host once the
 * file is read that it can save (or why it cannot), tells it each time the edits change, saves over the version the
 * host names (If-Match) answering the version written, and asks for elevation first where the file is not writable.
 * Built over stubs; the editor surface is not rendered, and an edit reaches the dialog as the editor emits it.
 */
describe('DtmplEditorDialogComponent -- drawn in a host page', () => {
    const PATH = '/pages/about.html/en.dtmpl';
    const URL = 'https://api.test/vfs/content?path=%2Fpages%2Fabout.html%2Fen.dtmpl';
    let http: HttpTestingController;
    let host: { readOnly: WritableSignal<boolean>; changed: Mock; refused: Mock; register: Mock };
    let writable: WritableSignal<boolean>;
    let request: Mock;
    /** What the host gives for the widgets of a template: most hosts nothing. */
    let translation: ContentAdapter | null;
    let places: { before: Mock; now: Mock };

    beforeEach(() => {
        places = { before: vi.fn(() => Promise.resolve(null)), now: vi.fn() };
        translation = null;
        host = { readOnly: signal(false), changed: vi.fn(), refused: vi.fn(), register: vi.fn() };
        writable = signal(true);
        request = vi.fn(() => of(true));
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule, DtmplEditorDialogComponent, NgxsModule.forRoot([AppConfigState])],
            providers: [
                { provide: DIALOG_DATA, useValue: { node: { id: 'n1', path: PATH, name: 'en.dtmpl', mimeType: 'text/x-dtmpl', permissions: { write: true } } } },
                { provide: EDITOR_HOST, useValue: host },
                { provide: DTMPL_CONTENT_ADAPTER, useFactory: () => translation },
                { provide: EDITOR_PLACES, useFactory: () => places },
                { provide: NativeDialogService, useValue: { input: () => Promise.resolve(null) } },
                { provide: ConfirmDialogService, useValue: { confirmDiscard: () => of(true) } },
                { provide: ToastService, useValue: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } },
                { provide: UnsavedChangesService, useValue: { watch: () => (): void => {} } },
                { provide: ErrorHandlerService, useValue: { humanize: () => 'The folder is read only.' } },
                { provide: VfsWriteAccessService, useValue: { forNode: () => ({ writable: writable.asReadonly(), request }) } },
                { provide: AuthoringContextService, useValue: { get: () => of({ themeSlug: null, css: [], js: [], contentMaxWidth: null }) } },
                { provide: DocumentPageSizeService, useValue: {} },
                { provide: DocumentPreviewService, useValue: {} },
            ],
        });
        TestBed.overrideComponent(DtmplEditorDialogComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA] } });
        TestBed.inject(Store).reset({
            appConfig: { loaded: true, config: { manifest: { vfs: { fileContentUrl: 'https://api.test/vfs/content?path={path}' } } } },
        });
        http = TestBed.inject(HttpTestingController);
    });
    afterEach(() => http.verify());

    function open(read: { content: string; contentHash: string | null } | 'unreadable' = { content: '<p>text</p>', contentHash: 'v1' }) {
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();
        for (const req of http.match(r => r.method === 'GET' && r.url === URL)) {
            if (read === 'unreadable') req.flush(null, { status: 500, statusText: 'Error' });
            else req.flush(read);
        }
        fixture.detectChanges();
        return fixture;
    }

    const registered = (): HostedEditor => {
        expect(host.register).toHaveBeenCalledTimes(1);
        return host.register.mock.calls[0]![0] as HostedEditor;
    };
    const buttons = (fixture: ReturnType<typeof open>): string[] =>
        (Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')) as HTMLButtonElement[])
            .map(b => (b.textContent ?? '').trim() || (b.getAttribute('title') ?? ''));

    /** Whether the browser lets a person into the editor: a field put in it is what the text would be. */
    const reached = (fixture: ReturnType<typeof open>): boolean => {
        const field = document.createElement('input');
        (fixture.nativeElement as HTMLElement).querySelector('.dtmpl-editor-dialog__body')!.append(field);
        field.focus();
        const yes = document.activeElement === field;
        field.remove();
        return yes;
    };

    it('draws no Close, fullscreen, Cancel or Save of its own', () => {
        const fixture = open();
        const labels = buttons(fixture);
        expect(labels).not.toContain('Save');
        expect(labels).not.toContain('Cancel');
        expect(labels).not.toContain('Toggle fullscreen');
        expect((fixture.nativeElement as HTMLElement).querySelector('.bi-x-lg')).toBeNull();
    });

    it('registers once read, and tells the host when the edits change', () => {
        const fixture = open();
        registered();
        expect(host.refused).not.toHaveBeenCalled();
        fixture.componentInstance.onContentChange('<p>text edited</p>');
        fixture.detectChanges();
        expect(host.changed).toHaveBeenCalled();
    });

    it('saves over the version the host names, answering the version written', async () => {
        const fixture = open();
        fixture.componentInstance.onContentChange('<p>text edited</p>');
        const answer = registered().save('v1');
        await Promise.resolve();
        const put = http.expectOne(r => r.method === 'PUT' && r.url === URL);
        expect(put.request.headers.get('If-Match')).toBe('"v1"');
        put.flush({ contentHash: 'v2' });
        await expect(answer).resolves.toBe('v2');
        expect(fixture.componentInstance.dirty()).toBe(false);
    });

    it('changed while a save is on its way: nothing can be pressed, and the host hears of the rest once it edits again', async () => {
        const fixture = open();
        fixture.componentInstance.onContentChange('<p>text edited</p>');
        fixture.detectChanges();
        expect(reached(fixture), 'the control: before the save').toBe(true);
        const answer = registered().save('v1');
        await Promise.resolve();
        fixture.detectChanges();
        expect(reached(fixture), 'while it is on its way').toBe(false);
        fixture.componentInstance.onContentChange('<p>text edited<img src="/a.png"></p>');
        fixture.detectChanges();
        host.changed.mockClear();
        http.expectOne(r => r.method === 'PUT' && r.url === URL).flush({ contentHash: 'v2' });
        await answer;
        // The host takes the file as saved and turns to reading.
        host.readOnly.set(true);
        fixture.detectChanges();
        expect(reached(fixture), 'after it').toBe(true);
        expect(host.changed).not.toHaveBeenCalled();
        host.readOnly.set(false);
        fixture.detectChanges();
        expect(host.changed).toHaveBeenCalledTimes(1);
    });

    it('a refused save lets go of the editor again', async () => {
        const fixture = open();
        const answer = registered().save('v1').catch(() => 'refused');
        await Promise.resolve();
        fixture.detectChanges();
        expect(reached(fixture)).toBe(false);
        http.expectOne(r => r.method === 'PUT').flush({}, { status: 412, statusText: 'Precondition Failed' });
        expect(await answer).toBe('refused');
        fixture.detectChanges();
        expect(reached(fixture)).toBe(true);
    });

    it('saved meanwhile (412) is refused with its status and no sentence; another refusal carries the server\'s', async () => {
        open();
        const changed = registered().save('v1');
        await Promise.resolve();
        http.expectOne(r => r.method === 'PUT').flush({}, { status: 412, statusText: 'Precondition Failed' });
        await expect(changed).rejects.toEqual(new HostedSaveRefused(412, null));
        const forbidden = registered().save('v1');
        await Promise.resolve();
        http.expectOne(r => r.method === 'PUT').flush({}, { status: 403, statusText: 'Forbidden' });
        await expect(forbidden).rejects.toEqual(new HostedSaveRefused(403, 'The folder is read only.'));
    });

    it('not writable here: elevation is asked first; declined, nothing is sent', async () => {
        open();
        writable.set(false);
        request.mockReturnValue(of(false));
        await expect(registered().save('v1')).rejects.toMatchObject({ status: 403 });
        expect(request).toHaveBeenCalledTimes(1);
        http.expectNone(r => r.method === 'PUT');
    });

    it('a file it cannot read, or whose version it cannot read, is refused with its reason and never registered', () => {
        open('unreadable');
        expect(host.refused).toHaveBeenCalledWith('This file could not be read, so it cannot be edited here.');
        expect(host.register).not.toHaveBeenCalled();
    });

    it('an unversioned read is refused, not offered a save', () => {
        open({ content: '<p>text</p>', contentHash: null });
        expect(host.refused).toHaveBeenCalledWith('The version of this file could not be read, so it is never saved over.');
        expect(host.register).not.toHaveBeenCalled();
    });

    /** The adapter the editor of a page is given. */
    const adapterOf = (fixture: ReturnType<typeof open>): ContentAdapter | null | undefined =>
        ((fixture.nativeElement as HTMLElement).querySelector('coolms-editor') as unknown as { contentAdapter?: ContentAdapter | null }).contentAdapter;

    it('tells the editor that a template is a stored text in a host with no translation of its own, and leaves the text as it is', () => {
        const adapter = adapterOf(open());
        const text = '<section class="lead"><p>{widget:media:1 preset="hero"}</p></section>';
        expect(adapter, 'the editor holds a text against what it would write only where it is given one').toBeTruthy();
        expect(adapter?.toEditor(text)).toBe(text);
        expect(adapter?.toStorage(text)).toBe(text);
    });

    it('asks for no place in a template, and tells none', () => {
        const fixture = open();
        (fixture.nativeElement as HTMLElement).querySelector('coolms-editor')!.dispatchEvent(new Event('placeChange'));
        expect([places.before, places.now].map(one => one.mock.calls.length)).toEqual([0, 0]);
    });

    it('gives the editor the translation of the host where it has one', () => {
        const own: ContentAdapter = { toEditor: (stored) => `to ${stored}`, toStorage: (html) => `from ${html}` };
        translation = own;
        expect(adapterOf(open())).toBe(own);
    });
});

/**
 * A Word file of a page that names its addresses, as one somebody shared: its id is all there is of a path, and its name
 * tells what it is. Everything goes to those addresses, and what needs a place among the person's own files is not there.
 */
describe('DtmplEditorDialogComponent -- a Word file whose page names its addresses', () => {
    const ID = '/0192f0c1-7a5e-7c3d-9b1e-3f2a4d5c6b7a', AT = `/api/v1/document/docx/shared${ID}`;
    const ADDRESS: HostedFileAddress = { open: AT, save: AT, withChanges: `${AT}?as=file` };
    const READ = {
        sections: [{ html: '<p>text</p>' }], footnotes: {}, contentHash: 'v1', source: 'from-package', losses: [],
        paper: { sizes: [], margins: [] },
    };
    let http: HttpTestingController;
    let host: { readOnly: WritableSignal<boolean>; changed: Mock; refused: Mock; register: Mock; address?: HostedFileAddress };
    let request: Mock;
    let places: { before: Mock; now: Mock };

    function open(address: HostedFileAddress | undefined, path: string, place: TextPlace | null = null, width = 900) {
        host = { readOnly: signal(false), changed: vi.fn(), refused: vi.fn(), register: vi.fn(), ...(address ? { address } : {}) };
        request = vi.fn(() => of(false));
        places = { before: vi.fn(() => Promise.resolve(place)), now: vi.fn() };
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule, DtmplEditorDialogComponent, NgxsModule.forRoot([AppConfigState])],
            providers: [
                { provide: DIALOG_DATA, useValue: { node: { id: 'n1', path, name: 'Offer.docx', mimeType: 'application/octet-stream' } } },
                { provide: EDITOR_HOST, useValue: host },
                { provide: NativeDialogService, useValue: {} },
                { provide: ConfirmDialogService, useValue: {} },
                { provide: ToastService, useValue: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } },
                { provide: UnsavedChangesService, useValue: { watch: () => (): void => {} } },
                { provide: ErrorHandlerService, useValue: { humanize: () => 'Refused.' } },
                // Not writable by the person's own rights, as a file of somebody else: the server says what the share allows.
                { provide: VfsWriteAccessService, useValue: { forNode: () => ({ writable: signal(false).asReadonly(), request }) } },
                { provide: AuthoringContextService, useValue: { get: () => of({ themeSlug: null, css: [], js: [], contentMaxWidth: null }) } },
                { provide: DocumentPageSizeService, useValue: {} },
                { provide: DocumentPreviewService, useValue: {} },
                { provide: EDITOR_PLACES, useFactory: () => places },
            ],
        });
        TestBed.overrideComponent(DtmplEditorDialogComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA] } });
        http = TestBed.inject(HttpTestingController);
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        (fixture.nativeElement as HTMLElement).style.width = `${width}px`;
        fixture.detectChanges();
        return fixture;
    }
    const given = (): HostedEditor => host.register.mock.calls[0]![0] as HostedEditor;
    afterEach(() => http.verify());
    /** The editor as this window draws it: what it is given, and what it tells. */
    const editorOf = (fixture: ReturnType<typeof open>): HTMLElement & { openAt?: TextPlace | null } =>
        (fixture.nativeElement as HTMLElement).querySelector('coolms-editor')!;

    it('hands the editor the place the person left the file at, and tells where they are, by the id of the file and the width', async () => {
        const place: TextPlace = { block: 12, into: 40, left: 0, zoom: 'fit' };
        for (const [address, path, width, said] of [[ADDRESS, ID, 900, 'wide'], [undefined, '/docs/Offer.docx', 390, 'narrow']] as const) {
            const fixture = open(address, path, place, width);
            expect(places.before.mock.calls, 'asked before the content is there').toEqual([['n1', said]]);
            http.expectOne(r => r.method === 'GET').flush(READ);
            await Promise.resolve();
            fixture.detectChanges();
            expect(editorOf(fixture).openAt).toEqual(place);
            expect(places.now).not.toHaveBeenCalled();

            editorOf(fixture).dispatchEvent(Object.assign(new Event('placeChange'), { block: 14 }));
            expect(places.now.mock.calls.map(([file, wide, at]) => [file, wide, at.block])).toEqual([['n1', said, 14]]);
            expect(host.changed, 'and it is no change of the file').not.toHaveBeenCalled();

            // Save as a copy: the editor goes on in the copy, whose id is not known here.
            fixture.componentInstance.target.set({ path: '/docs/Offer (copy).docx', version: 'c1' });
            editorOf(fixture).dispatchEvent(Object.assign(new Event('placeChange'), { block: 20 }));
            expect(places.now).toHaveBeenCalledTimes(1);
            fixture.destroy();
            TestBed.resetTestingModule();
        }
    });

    it('asks for the place again by Reload, and hands the editor the one the person was at', async () => {
        const fixture = open(undefined, '/docs/Offer.docx', { block: 12, into: 40, left: 0, zoom: 'fit' });
        const answered = async (): Promise<void> => {
            http.expectOne(r => r.method === 'GET').flush(READ);
            await new Promise(done => setTimeout(done));
            fixture.detectChanges();
        };
        await answered();
        const first = editorOf(fixture);
        expect(first.openAt?.block).toBe(12);

        places.before.mockResolvedValue({ block: 90, into: 7, left: 0, zoom: 100 });
        fixture.componentInstance.reload();
        fixture.detectChanges();
        await answered();
        expect(editorOf(fixture) === first, 'the editor is another one').toBe(false);
        expect(editorOf(fixture).openAt?.block).toBe(90);

        // A copy is edited by now: the place asked for by the id of the file opened is not the copy's.
        fixture.componentInstance.target.set({ path: '/docs/Offer (copy).docx', version: 'c1' });
        fixture.componentInstance.reload();
        fixture.detectChanges();
        await answered();
        expect(places.before).toHaveBeenCalledTimes(2);
        expect(editorOf(fixture).openAt).toBeNull();
    });

    it('reads and saves it there, asks for no elevation, and offers no copy and no download', async () => {
        const fixture = open(ADDRESS, ID);
        http.expectOne(r => r.method === 'GET' && r.url === AT).flush(READ);
        fixture.detectChanges();
        const editor = fixture.componentInstance;
        expect(host.refused).not.toHaveBeenCalled();
        expect([editor.profileName(), editor.isDdoc(), editor.copyable()], 'a Word file by its address, whatever its type says').toEqual(['word', true, false]);
        expect(given().copy).toBeUndefined();

        const done = given().save('v1');
        const save = http.expectOne(r => r.method === 'PUT' && r.url === AT);
        expect(save.request.headers.get('If-Match')).toBe('"v1"');
        expect(save.request.body.sections).toHaveLength(1);
        save.flush({ contentHash: 'v2' });
        expect(await done).toBe('v2');
        expect(request).not.toHaveBeenCalled();
    });

    it('hands back the file with the edits in it, over the version named, with the body of a save, or the words of a refusal', async () => {
        const fixture = open(ADDRESS, ID);
        http.expectOne(AT).flush(READ);
        fixture.detectChanges();
        const done = given().withChanges!('v1');
        const asked = http.expectOne(r => r.method === 'POST' && r.url === ADDRESS.withChanges);
        expect(asked.request.headers.get('If-Match')).toBe('"v1"');
        expect(asked.request.body.sections).toHaveLength(1);
        asked.flush(new Blob(['PK']));
        expect(await (await done).text()).toBe('PK');

        const refused = given().withChanges!('v1').catch((err: unknown) => err);
        http.expectOne(ADDRESS.withChanges).flush(
            new Blob([JSON.stringify({ type: '/errors/document/version-not-kept', detail: 'The version you opened is not kept any more.' })]),
            { status: 410, statusText: 'Gone' },
        );
        const said = await refused as HostedSaveRefused;
        expect(said).toBeInstanceOf(HostedSaveRefused);
        expect([said.status, said.sentence]).toEqual([410, 'The version you opened is not kept any more.']);
    });

    const COPY = '/api/v1/document/docx/copy?path=%2Fdocs%2FMine.docx&from=%2Fdocs%2FOffer.docx';
    const refusedCopy = async (type: string | null, status: number): Promise<[number, string | null]> => {
        const refused = given().copy!('Mine.docx').catch((err: unknown) => err);
        http.expectOne(COPY).flush(type === null ? null : { type, title: 'No', detail: 'The words of the server.' }, { status, statusText: 'No' });
        const said = await refused as HostedSaveRefused;
        expect(said).toBeInstanceOf(HostedSaveRefused);
        return [said.status, said.sentence];
    };

    it('makes a copy of what stands on the screen, over the version opened, and stays at its own file with the edits unsaved', async () => {
        const fixture = open(undefined, '/docs/Offer.docx');
        http.expectOne(r => r.method === 'GET').flush(READ);
        fixture.detectChanges();
        fixture.componentInstance.onContentChange('<p>mine</p>');
        host.readOnly.set(true);
        fixture.detectChanges();
        const done = given().copy!('Mine');
        const asked = http.expectOne(COPY);
        expect([asked.request.method, asked.request.headers.get('If-Match')]).toEqual(['POST', '"v1"']);
        expect(JSON.stringify(asked.request.body.sections), 'the edits, and not what was read').toContain('<p>mine</p>');
        asked.flush({ path: '/docs/Mine.docx', contentHash: 'c1', droppedPictures: 1, unknownFormats: [{ id: 'x', places: 2 }] });
        const copy = await done;
        expect(copy.path).toBe('/docs/Mine.docx');
        expect(copy.said).toEqual([expect.stringContaining('One picture was not saved'), expect.stringContaining('some of its formatting is not')]);
        expect([fixture.componentInstance.dirty(), fixture.componentInstance.saving()]).toEqual([true, false]);

        const elsewhere = given().copy!('Mine.docx', '/home/u');
        http.expectOne('/api/v1/document/docx/copy?path=%2Fhome%2Fu%2FMine.docx&from=%2Fdocs%2FOffer.docx').flush({ contentHash: 'c2' });
        expect(await elsewhere).toEqual({ path: '/home/u/Mine.docx', said: [] });
    });

    it('a refused copy says why: gone and no longer kept by their status, a missing folder as a sentence alone', async () => {
        const fixture = open(undefined, '/docs/Offer.docx');
        http.expectOne(r => r.method === 'GET').flush(READ);
        fixture.detectChanges();
        const said = 'The words of the server.';
        expect(await refusedCopy('/errors/document/name-taken', 409)).toEqual([409, said]);
        expect(await refusedCopy('/errors/document/original-gone', 404)).toEqual([404, said]);
        expect(await refusedCopy('/errors/document/folder-not-found', 404)).toEqual([0, said]);
        expect(await refusedCopy('/errors/document/version-not-kept', 410)).toEqual([410, said]);
        const [status, sentence] = await refusedCopy(null, 500);
        expect(status).toBe(500);
        expect(sentence).toBeTruthy();
    });

    it('the control: without addresses the path is asked, elevation comes first, and there is no such file', async () => {
        const fixture = open(undefined, '/docs/Offer.docx');
        http.expectOne('/api/v1/document/docx/content?path=%2Fdocs%2FOffer.docx').flush(READ);
        fixture.detectChanges();
        expect([given().withChanges, given().copyNeedsOriginal]).toEqual([undefined, true]);
        const refused = await given().save('v1').catch((err: unknown) => err) as HostedSaveRefused;
        expect([refused.status, request.mock.calls.length]).toEqual([403, 1]);
    });
});
