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
    AuthoringContextService, ConfirmDialogService, EDITOR_HOST, HostedSaveRefused, NativeDialogService, ToastService,
    UnsavedChangesService, VfsWriteAccessService, type HostedEditor,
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

    beforeEach(() => {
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

    it('gives the editor the translation of the host where it has one', () => {
        const own: ContentAdapter = { toEditor: (stored) => `to ${stored}`, toStorage: (html) => `from ${html}` };
        translation = own;
        expect(adapterOf(open())).toBe(own);
    });
});
