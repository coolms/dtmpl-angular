import { vi } from 'vitest';
import { DOCX_MIME } from './ddoc-document.service';
import type { Mock } from 'vitest';
import { HttpClientTestingModule, HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { NgxsModule, Store } from '@ngxs/store';
import { NEVER, of } from 'rxjs';
import { AppConfigState, ErrorHandlerService } from '@coolms/core-angular';
import {
    AuthoringContextService, ConfirmDialogService, NativeDialogService, ToastService, UnsavedChangesService,
    VfsWriteAccessService,
} from '@coolms/ui-angular';
import { DtmplEditorDialogComponent } from './dtmpl-editor-dialog.component';
import { DDOC_DOCUMENT_MIME } from './ddoc-document.service';
import { DocumentPageSizeService } from './document-page-size.service';
import { DocumentPreviewService } from './document-preview.service';

const BINARY = 'https://api.test/vfs/binary';

/** The dialog over stubs, opened on the node given; the editor surface and the previews are not rendered. */
function configure(
    node: Record<string, unknown>,
    dialogs: { input: () => Promise<string | null> },
    discard: () => boolean,
    toast: object = { success: (): void => {}, error: (): void => {} },
): void {
    TestBed.configureTestingModule({
        imports: [HttpClientTestingModule, DtmplEditorDialogComponent, NgxsModule.forRoot([AppConfigState])],
        providers: [
            { provide: DIALOG_DATA, useValue: { node } },
            { provide: DialogRef, useValue: { close: (): void => {} } },
            { provide: NativeDialogService, useValue: dialogs },
            { provide: ConfirmDialogService, useValue: { confirmDiscard: () => of(discard()) } },
            { provide: ToastService, useValue: toast },
            { provide: UnsavedChangesService, useValue: { watch: () => (): void => {} } },
            { provide: ErrorHandlerService, useValue: { humanize: () => 'refused' } },
            { provide: VfsWriteAccessService, useValue: { forNode: () => ({ writable: signal(true).asReadonly(), request: () => of(true) }) } },
            { provide: AuthoringContextService, useValue: { get: () => of({ themeSlug: null, css: [], js: [], contentMaxWidth: null }) } },
            { provide: DocumentPageSizeService, useValue: {} },
            { provide: DocumentPreviewService, useValue: {} },
        ],
    });
    // The editor surface and the previews are not what is under test, and they load a great deal.
    TestBed.overrideComponent(DtmplEditorDialogComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA] } });
    TestBed.inject(Store).reset({
        appConfig: {
            loaded: true,
            config: { manifest: { vfs: { fileContentUrl: 'https://api.test/vfs/content?path={path}', binaryWriteUrl: BINARY } } },
        },
    });
}

/**
 * A `.dtmpl` saves only over the version it was read at.
 *
 * The editor reads the content and its version in one read, and every save names that version (If-Match). A file
 * saved by someone else since is refused (412), one deleted since is not made again (404), and the editor then says
 * so and offers Reload or Save as a copy - it never retries on its own and never merges. Two people editing one
 * file therefore never overwrite each other unseen, which is what the version is for.
 *
 * The server here is a fake that keeps one file the way the real one does: a save naming the current version is
 * applied and answers the new version; one naming another is refused 412; one naming none is applied unchecked, as
 * the real server still does for a client that sends none. The editor surface itself is not rendered: what is under
 * test is what reaches the file, and an edit reaches the dialog through `onContentChange`, as the editor emits it.
 */
describe('DtmplEditorDialogComponent -- saves over the version it read', () => {
    const PATH = '/pages/about.html/en.dtmpl';
    const URL = 'https://api.test/vfs/content?path=%2Fpages%2Fabout.html%2Fen.dtmpl';
    let httpMock: HttpTestingController;
    let copyName: string | null;
    let discard: boolean;

    /** The one file both sessions open, as the server holds it. */
    let stored: { content: string; hash: string; deleted: boolean };
    let saves: number;

    beforeEach(() => {
        copyName = 'en (copy).dtmpl';
        discard = true;
        stored = { content: '<p>opening text</p>', hash: 'v1', deleted: false };
        saves = 0;
        configure({ id: 'n1', path: PATH, name: 'en.dtmpl', mimeType: 'text/x-dtmpl', permissions: { write: true } },
            { input: () => Promise.resolve(copyName) }, () => discard);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    /** The server's answer to every pending read and save of the file. */
    function serve(): void {
        for (const req of httpMock.match(URL)) {
            answer(req);
        }
    }

    function answer(req: TestRequest): void {
        if (req.request.method === 'GET') {
            req.flush({ content: stored.content, contentHash: stored.hash });

            return;
        }
        saves++;
        const named = req.request.headers.get('If-Match');
        if (stored.deleted) {
            req.flush({ title: 'Not Found' }, { status: 404, statusText: 'Not Found' });

            return;
        }
        if (named !== null && named !== `"${stored.hash}"`) {
            req.flush({ title: 'Precondition Failed' }, { status: 412, statusText: 'Precondition Failed' });

            return;
        }
        stored = { content: req.request.body.content, hash: 'v' + (Number(stored.hash.slice(1)) + 1), deleted: false };
        req.flush({ contentHash: stored.hash });
    }

    function open() {
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();

        return fixture;
    }

    function edit(fixture: ReturnType<typeof open>, html: string): void {
        fixture.componentInstance.onContentChange(html);
        fixture.detectChanges();
    }

    function click(fixture: ReturnType<typeof open>, label: string): void {
        const button = (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
            .find(b => (b.textContent ?? '').trim() === label);
        if (!button) throw new Error('no button "' + label + '"');
        button.click();
        fixture.detectChanges();
    }

    function notice(fixture: ReturnType<typeof open>): string {
        return (fixture.nativeElement.querySelector('.dtmpl-editor-dialog__notice')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    it('the header names the file alone and the footer shows no media type', () => {
        const editor = open();
        serve();
        editor.detectChanges();

        const title = (editor.nativeElement.querySelector('.dtmpl-editor-dialog__title').textContent ?? '').trim();
        expect(title).toBe('en.dtmpl');
        expect(editor.nativeElement.querySelector('.dtmpl-editor-dialog__status').textContent.trim()).toBe('');
    });

    it('shows the text as it stands at every opening of the preview, and asks for the theme once, also where there is none', () => {
        const editor = open();
        serve();
        editor.detectChanges();
        const asked = vi.spyOn(TestBed.inject(AuthoringContextService), 'get');
        const preview = (shown: boolean): string => {
            editor.componentInstance.preview.set(shown);
            editor.detectChanges();
            return editor.componentInstance.previewHtml();
        };
        expect(preview(true)).toContain('opening text');
        preview(false);
        edit(editor, '<p>typed while it was closed</p>');
        expect(editor.componentInstance.previewHtml(), 'a closed one is fed nothing').toContain('opening text');
        expect(preview(true)).toBe('<p>typed while it was closed</p>');
        expect(asked).toHaveBeenCalledTimes(1);
    });

    it('gives the tools the whole width with the preview beside the text, on tabs as in one row', () => {
        const editor = open();
        serve();
        editor.componentInstance.preview.set(true);
        editor.detectChanges();
        const root = editor.nativeElement as HTMLElement, body = root.querySelector<HTMLElement>('.dtmpl-editor-dialog__body--split')!;
        root.style.cssText = 'display: block; width: 1200px; height: 700px';
        // Stand-ins for the parts of the editor, with the one style of the tabs that counts here.
        const parts = {
            row: '<div class="cms-editor__toolbar" style="height: 36px"></div>',
            tabs: '<style>cms-toolbar-tabs { display: contents; }</style><cms-toolbar-tabs><div class="names" style="height: 28px"></div><div class="tools" style="height: 36px"></div></cms-toolbar-tabs>',
        };
        for (const [kind, tools] of Object.entries(parts)) {
            root.querySelector('coolms-editor')!.innerHTML = `<div class="cms-editor">${tools}<div class="cms-editor__mount"></div></div>`;
            const box = (part: string): DOMRect => root.querySelector(part)!.getBoundingClientRect(), whole = body.getBoundingClientRect();
            for (const part of kind === 'row' ? ['.cms-editor__toolbar'] : ['.names', '.tools']) {
                expect([box(part).left, box(part).right], part).toEqual([whole.left, whole.right]);
            }
            const foot = box(kind === 'row' ? '.cms-editor__toolbar' : '.tools').bottom;
            expect([box('.cms-editor__mount').top, box('.dtmpl-editor-dialog__pane--preview').top], kind).toEqual([foot, foot]);
        }
    });

    it('saves naming the version it read, and the next save names the version that save answered', () => {
        const editor = open();
        serve();
        editor.detectChanges();

        edit(editor, '<p>first</p>');
        click(editor, 'Save');
        const first = httpMock.expectOne(URL);
        expect(first.request.method).toBe('PUT');
        expect(first.request.headers.get('If-Match')).toBe('"v1"');
        answer(first);
        editor.detectChanges();

        edit(editor, '<p>second</p>');
        click(editor, 'Save');
        const second = httpMock.expectOne(URL);
        expect(second.request.headers.get('If-Match')).toBe('"v2"');
        answer(second);
        expect(stored.content).toBe('<p>second</p>');
    });

    it('edited while a save is on its way: the typing goes on, and a change made since is unsaved', () => {
        const editor = open();
        serve();
        editor.detectChanges();
        const root = (): Element => editor.nativeElement.querySelector('.dtmpl-editor-dialog');

        edit(editor, '<p>first</p>');
        click(editor, 'Save');
        const first = httpMock.expectOne(URL);
        expect(root().hasAttribute('inert'), 'a window of its own is not held').toBe(false);
        edit(editor, '<p>second</p>');
        answer(first);
        editor.detectChanges();

        expect(stored.content).toBe('<p>first</p>');
        expect(editor.componentInstance.dirty(), 'the change made since is not stored').toBe(true);
        click(editor, 'Save');
        serve();
        expect(stored.content).toBe('<p>second</p>');
        expect(editor.componentInstance.dirty()).toBe(false);
    });

    it('closed while a save is on its way, after typing: it asks', () => {
        const editor = open();
        serve();
        editor.detectChanges();
        edit(editor, '<p>first</p>');
        click(editor, 'Save');
        edit(editor, '<p>second</p>');
        const asked = vi.spyOn(TestBed.inject(ConfirmDialogService), 'confirmDiscard');
        click(editor, 'Cancel');
        expect(asked).toHaveBeenCalledTimes(1);
        serve();
        editor.detectChanges();
        click(editor, 'Cancel');
        expect(asked, 'the save answered, the typing is not in it').toHaveBeenCalledTimes(2);
    });

    it('two sessions on one file: the second save is refused, and nothing of either is lost', () => {
        const alice = open();
        const bob = open();
        serve();
        alice.detectChanges();
        bob.detectChanges();

        edit(bob, '<p>from Bob</p>');
        click(bob, 'Save');
        serve();

        edit(alice, '<p>from Alice</p>');
        click(alice, 'Save');
        serve();
        alice.detectChanges();

        // Bob's save stands: Alice's did not overwrite it.
        expect(stored.content).toBe('<p>from Bob</p>');
        expect(stored.hash).toBe('v2');
        // Alice is told, and her edits are still in her editor, unsaved.
        expect(notice(alice)).toContain('saved by someone else since you opened it');
        expect(alice.componentInstance.editorContent()).toBe('<p>from Alice</p>');
        expect(alice.componentInstance.dirty()).toBe(true);
        // One save each: the refused one was not retried.
        expect(saves).toBe(2);
    });

    it('a file deleted since it was opened is not made again: 404, said, and no Reload offered', () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored.deleted = true;

        edit(editor, '<p>late edit</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();

        expect(notice(editor)).toContain('deleted since you opened it');
        expect(notice(editor)).not.toContain('Reload');
        expect(editor.componentInstance.editorContent()).toBe('<p>late edit</p>');
    });

    it('Reload, confirmed, reads the file and its version again; declined, the edits stay', () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored = { content: '<p>someone else</p>', hash: 'v7', deleted: false };

        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();

        discard = false;
        click(editor, 'Reload');
        httpMock.expectNone(URL);
        expect(editor.componentInstance.editorContent()).toBe('<p>mine</p>');

        discard = true;
        click(editor, 'Reload');
        serve();
        editor.detectChanges();
        expect(editor.componentInstance.editorContent()).toBe('<p>someone else</p>');
        expect(notice(editor)).toBe('');

        // The reload's version is the one the next save names.
        edit(editor, '<p>after reload</p>');
        click(editor, 'Save');
        const save = httpMock.expectOne(URL);
        expect(save.request.headers.get('If-Match')).toBe('"v7"');
        answer(save);
    });

    it('Save as a copy writes next to the original with overwrite off, and the editor then edits the copy', async () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored.hash = 'v9';

        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();
        click(editor, 'Save as a copy');
        await Promise.resolve();
        await Promise.resolve();

        const copy = httpMock.expectOne(BINARY);
        const form = copy.request.body as FormData;
        expect(form.get('path')).toBe('/pages/about.html/en (copy).dtmpl');
        expect(form.get('overwrite')).toBe('0');
        expect(await (form.get('file') as Blob).text()).toBe('<p>mine</p>');
        copy.flush({ contentHash: 'c1' });
        editor.detectChanges();
        expect(notice(editor)).toBe('');
        expect(editor.nativeElement.querySelector('.dtmpl-editor-dialog__title').textContent).toContain('en (copy).dtmpl');

        // The original was not touched; the next save goes to the copy, naming its version.
        expect(stored.content).toBe('<p>opening text</p>');
        edit(editor, '<p>more</p>');
        click(editor, 'Save');
        const next = httpMock.expectOne('https://api.test/vfs/content?path=%2Fpages%2Fabout.html%2Fen%20(copy).dtmpl');
        expect(next.request.headers.get('If-Match')).toBe('"c1"');
        next.flush({ contentHash: 'c2' });
    });

    it('a copy names the file it is made from: the one opened, then the copy that is being edited', async () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored.hash = 'v9';
        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();

        const made = async (answer: object): Promise<FormDataEntryValue | null> => {
            click(editor, 'Save as a copy');
            await Promise.resolve();
            await Promise.resolve();
            const copy = httpMock.expectOne(BINARY);
            copy.flush(answer);
            editor.detectChanges();
            return (copy.request.body as FormData).get('copyOf');
        };
        const refused = (): void => {
            edit(editor, '<p>more</p>');
            click(editor, 'Save');
            httpMock.expectOne('https://api.test/vfs/content?path=%2Fpages%2Fabout.html%2Fen%20(copy).dtmpl').flush({ title: 'Precondition Failed' }, { status: 412, statusText: 'Precondition Failed' });
            editor.detectChanges();
        };
        expect(await made({ id: 'n2', contentHash: 'c1' })).toBe('n1');
        refused();
        expect(await made({ contentHash: 'c2' }), 'the copy that was made').toBe('n2');
        refused();
        expect(await made({ id: 'n4', contentHash: 'c3' }), 'an answer without an id leaves the one before').toBe('n2');
    });

    it('a copy names the file it is made from also where that was deleted meanwhile', async () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored.deleted = true;
        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();
        click(editor, 'Save as a copy');
        await Promise.resolve();
        await Promise.resolve();
        const copy = httpMock.expectOne(BINARY);
        expect((copy.request.body as FormData).get('copyOf')).toBe('n1');
        copy.flush({ id: 'n2', contentHash: 'c1' });
    });

    it('a copy names the file the text was read from, where another one has come to its place', async () => {
        const editor = open();
        httpMock.expectOne(URL).flush({ content: stored.content, contentHash: stored.hash, fileId: 'n7' });
        editor.detectChanges();
        stored.deleted = true;
        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();
        click(editor, 'Save as a copy');
        await Promise.resolve();
        await Promise.resolve();
        const copy = httpMock.expectOne(BINARY);
        expect((copy.request.body as FormData).get('copyOf')).toBe('n7');
        copy.flush({ id: 'n8', contentHash: 'c1' });
    });

    it('a picture that arrives while a copy of a template is being made is unsaved, and goes to the copy', async () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored.hash = 'v9';
        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();
        click(editor, 'Save as a copy');
        await Promise.resolve();
        await Promise.resolve();
        const copy = httpMock.expectOne(BINARY);
        edit(editor, '<p>mine<img src="/a.png"></p>');
        copy.flush({ contentHash: 'c1' });
        editor.detectChanges();
        expect(editor.componentInstance.dirty()).toBe(true);
        click(editor, 'Save');
        const next = httpMock.expectOne('https://api.test/vfs/content?path=%2Fpages%2Fabout.html%2Fen%20(copy).dtmpl');
        expect(next.request.body.content).toBe('<p>mine<img src="/a.png"></p>');
        next.flush({ contentHash: 'c2' });
        expect(editor.componentInstance.dirty()).toBe(false);
    });

    it('a refused copy says the server\'s declared words, naming the copy', async () => {
        const editor = open();
        serve();
        editor.detectChanges();
        stored.hash = 'v9';
        const error = vi.spyOn(TestBed.inject(ToastService), 'error').mockImplementation(() => undefined);

        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        serve();
        editor.detectChanges();
        click(editor, 'Save as a copy');
        await Promise.resolve();
        await Promise.resolve();

        httpMock.expectOne(BINARY).flush({ type: '/errors/files/already-exists', title: 'Already exists', status: 409, detail: 'A file named en (copy).dtmpl is already here.' }, { status: 409, statusText: 'Conflict' });
        expect(error).toHaveBeenCalledExactlyOnceWith('A file named en (copy).dtmpl is already here.', 'en (copy).dtmpl');
    });

    it('a read that names no version: nothing is saved over the file, the edits go to a copy', async () => {
        const editor = open();
        httpMock.expectOne(URL).flush({ content: stored.content });
        editor.detectChanges();
        expect(notice(editor)).toContain('could not be read');

        copyName = null;
        edit(editor, '<p>mine</p>');
        click(editor, 'Save');
        await Promise.resolve();
        httpMock.expectNone(URL);
        expect(editor.componentInstance.editorContent()).toBe('<p>mine</p>');
    });

    it('a read that failed leaves no editor to save from: no Save, only Reload, and nothing written', async () => {
        const editor = open();
        httpMock.expectOne(URL).flush({ title: 'Server Error' }, { status: 500, statusText: 'Server Error' });
        editor.detectChanges();
        expect(notice(editor)).toContain('could not be read, so it cannot be edited here');
        expect(notice(editor)).not.toContain('Save as a copy');
        expect(editor.nativeElement.querySelector('coolms-editor'), 'no editor over an unread file').toBeNull();

        // Even an edit that reached it leaves Save off, and a save asked for anyway writes nothing.
        let asked = 0;
        TestBed.inject(NativeDialogService).input = (() => { asked++; return Promise.resolve(null); }) as never;
        edit(editor, '<p>typed into an empty editor</p>');
        const save = (Array.from(editor.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
            .find(b => (b.textContent ?? '').trim() === 'Save');
        expect(save?.disabled, 'Save is off, edited or not').toBe(true);
        editor.componentInstance.save();
        await Promise.resolve();
        httpMock.expectNone(URL);
        httpMock.expectNone(BINARY);
        expect(asked, 'no copy offered: there is nothing read to copy').toBe(0);
        expect(stored.content).toBe('<p>opening text</p>');

        // Reload reads it again, and a good read gives the editor back.
        click(editor, 'Reload');
        serve();
        editor.detectChanges();
        expect(notice(editor)).toBe('');
        expect(editor.nativeElement.querySelector('coolms-editor')).not.toBeNull();
    });
});

/**
 * A `.ddoc` that could not be read leaves no editor to save from.
 *
 * Its save sends the sections by position, so an empty editor saved over a document whose read failed would have
 * replaced its first section with whatever was typed into the blank. The read failing, the dialog shows no editor, Save
 * is off, and Reload is the way back.
 */
describe('DtmplEditorDialogComponent -- a .ddoc that could not be read', () => {
    const DDOC = '/api/v1/document/ddoc/content?path=%2Fdocs%2Freport.ddoc';
    let httpMock: HttpTestingController;

    beforeEach(() => {
        configure({ id: 'd1', path: '/docs/report.ddoc', name: 'report.ddoc', mimeType: DDOC_DOCUMENT_MIME, permissions: { write: true } },
            { input: () => Promise.resolve(null) }, () => true);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    it('no editor, no Save, and a save asked for anyway writes nothing', () => {
        const editor = TestBed.createComponent(DtmplEditorDialogComponent);
        editor.detectChanges();
        httpMock.expectOne(DDOC).flush({ title: 'Server Error' }, { status: 500, statusText: 'Server Error' });
        editor.detectChanges();

        const text = (editor.nativeElement.querySelector('.dtmpl-editor-dialog__notice')?.textContent ?? '').replace(/\s+/g, ' ');
        expect(text).toContain('could not be read, so it cannot be edited here');
        expect(editor.nativeElement.querySelector('coolms-editor'), 'no editor over an unread document').toBeNull();

        editor.componentInstance.onContentChange('<p>typed into an empty editor</p>');
        editor.componentInstance.save();
        httpMock.expectNone(DDOC);
    });
});

/**
 * A `.ddoc` saves only over the version it was read at.
 *
 * The read answers the version; every save sends it as If-Match; a newer version is refused (412) and a document gone
 * is not made again (404), and the editor says so. Save as a copy asks the server to compose the copy from the
 * original AT the version read plus the edits, so no edit made since is merged in. The fake keeps one document (one
 * section's body is enough here) and every version it has had, the way the server keeps a revision per content hash.
 */
describe('DtmplEditorDialogComponent -- a .ddoc saves over the version it read', () => {
    const DDOC = '/api/v1/document/ddoc/content?path=%2Fdocs%2Freport.ddoc';
    const COPY = '/api/v1/document/ddoc/copy?path=%2Fdocs%2Freport%20(copy).ddoc&from=%2Fdocs%2Freport.ddoc';
    let httpMock: HttpTestingController;
    let copyName: string | null;
    let stored: { html: string; hash: string; deleted: boolean };
    let revisions: Record<string, string>;
    let saves: number;

    beforeEach(() => {
        copyName = 'report (copy).ddoc';
        stored = { html: '<p>opening text</p>', hash: 'd1', deleted: false };
        revisions = { d1: '<p>opening text</p>' };
        saves = 0;
        configure({ id: 'd1', path: '/docs/report.ddoc', name: 'report.ddoc', mimeType: DDOC_DOCUMENT_MIME, permissions: { write: true } },
            { input: () => Promise.resolve(copyName) }, () => true);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    const page = {
        widthTwips: 11906, heightTwips: 16838, orientation: 'portrait', margins: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
        preset: 'a4', marginPreset: 'normal',
    };
    /** Three sections, each with its paper, as the server always sends it. */
    const three = ['<p>a</p>', '<p>b</p>', '<p>c</p>'].map(html => ({ html, page }));

    const read = (html: string, hash: string | null) => ({
        defaults: { fontName: 'Carlito', fontSizePoints: 11 },
        paper: { sizes: [], orientations: [], margins: [] },
        sections: [{ html }],
        footnotes: {},
        contentHash: hash,
    });

    function serve(): void {
        for (const req of httpMock.match(DDOC)) {
            if (req.request.method === 'GET') {
                req.flush(read(stored.html, stored.hash));
                continue;
            }
            saves++;
            if (stored.deleted) {
                req.flush({ title: 'Not Found' }, { status: 404, statusText: 'Not Found' });
                continue;
            }
            // A save naming another version is refused; one naming none is applied unchecked, as the server does.
            const named = req.request.headers.get('If-Match');
            if (named !== null && named !== `"${stored.hash}"`) {
                req.flush({ title: 'Precondition Failed' }, { status: 412, statusText: 'Precondition Failed' });
                continue;
            }
            const hash = 'd' + (Number(stored.hash.slice(1)) + 1);
            stored = { html: req.request.body.sections[0].html, hash, deleted: false };
            revisions[hash] = stored.html;
            req.flush({ contentHash: hash });
        }
    }

    function open() {
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();

        return fixture;
    }

    function edit(fixture: ReturnType<typeof open>, html: string): void {
        fixture.componentInstance.onContentChange(html);
        fixture.detectChanges();
    }

    function notice(fixture: ReturnType<typeof open>): string {
        return (fixture.nativeElement.querySelector('.dtmpl-editor-dialog__notice')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    it('shows the footnotes where the document has some, until the person says otherwise', () => {
        const doc = open();
        serve();
        doc.detectChanges();
        const panel = (): Element | null => doc.nativeElement.querySelector('app-ddoc-footnotes-panel');
        expect(panel()).toBeNull();
        doc.componentInstance.notesOpen.set(true);
        doc.detectChanges();
        expect(panel()).not.toBeNull();
        doc.componentInstance.notesOpen.set(null);
        doc.componentInstance.ddocFootnotes.set({ '1': 'A note.' });
        doc.detectChanges();
        expect(panel()).not.toBeNull();
        doc.componentInstance.notesOpen.set(false);
        doc.detectChanges();
        expect(panel(), 'put away, they stay away').toBeNull();
    });

    it('says which pictures did not come in and which a save or a copy left out, until that is read', async () => {
        const doc = open();
        serve();
        const said = (): string[] => {
            doc.detectChanges();

            return Array.from(doc.nativeElement.querySelectorAll('[data-test="document-pictures"] > div > div') as NodeListOf<HTMLElement>, (line) => line.textContent!.trim());
        };
        const saved = (droppedPictures?: number): void => {
            edit(doc, `<p>${Math.random()}</p>`);
            doc.componentInstance.save();
            httpMock.expectOne(DDOC).flush({ contentHash: 'd1', ...(droppedPictures === undefined ? {} : { droppedPictures }) });
        };
        doc.detectChanges();
        expect(said()).toEqual([]);
        doc.debugElement.query((one) => one.name === 'coolms-editor').triggerEventHandler('picturesLeftOut', 1);
        expect(said()).toEqual([expect.stringMatching(/^One picture did not come in: it is only a web address/)]);
        saved(2);
        expect(said()).toEqual([expect.stringMatching(/^One picture did not/), '2 pictures were not saved: they are only addresses, or not PNG, JPEG, GIF or BMP pictures.']);
        doc.nativeElement.querySelector('[data-test="document-pictures"] button').click();
        expect(said()).toEqual([]);
        saved(1);
        expect(said()).toEqual(['One picture was not saved: it is only an address, or not a PNG, JPEG, GIF or BMP picture.']);
        saved();
        expect(said(), 'the next save had them all, or a server that does not say').toEqual([]);
        edit(doc, '<p>a copy</p>');
        await doc.componentInstance.saveAsCopy();
        httpMock.expectOne(COPY).flush({ path: '/docs/report (copy).ddoc', contentHash: 'c1', droppedPictures: 3 }, { status: 201, statusText: 'Created' });
        expect(said()).toEqual([expect.stringMatching(/^3 pictures were not saved/)]);
    });

    it('says that formatting was not saved, once, and again only for another format or more places of one', async () => {
        const doc = open();
        serve();
        const said = (): string | null => {
            doc.detectChanges();

            return (doc.nativeElement.querySelector('[data-test="document-formats"] > div') as HTMLElement | null)?.textContent?.trim() ?? null;
        };
        const line = 'The text is saved, but some of its formatting is not, such as small caps or the borders of a paragraph. This happens to text pasted from another document.';
        const read = (): void => doc.nativeElement.querySelector('[data-test="document-formats"] button').click();
        const formats = (places: Record<string, number>) => ({ unknownFormats: Object.entries(places).map(([id, many]) => ({ id, places: many })) });
        const saved = (places?: Record<string, number>): void => {
            edit(doc, `<p>${Math.random()}</p>`);
            doc.componentInstance.save();
            httpMock.expectOne(DDOC).flush({ contentHash: 'd1', ...(places === undefined ? {} : formats(places)) });
        };
        saved({});
        expect(said()).toBeNull();
        saved({ aaaaaaaaaaaa: 3 });
        expect(said()).toBe(line);
        saved();
        expect(said(), 'an answer that does not say takes no line away').toBe(line);
        read();
        expect(said()).toBeNull();
        saved({ aaaaaaaaaaaa: 3 });
        expect(said(), 'the same ones once more, and they were read').toBeNull();
        saved({ bbbbbbbbbbbb: 3 });
        expect(said(), 'as many of another format').toBe(line);
        read();
        saved({ bbbbbbbbbbbb: 4 });
        expect(said(), 'one place more').toBe(line);
        read();
        saved({ bbbbbbbbbbbb: 1 });
        expect(said(), 'fewer of what was read').toBeNull();
        saved({ bbbbbbbbbbbb: 2 });
        expect(said(), 'more than were left').toBe(line);
        read();
        saved({});
        expect(said()).toBeNull();
        saved({ bbbbbbbbbbbb: 1 });
        expect(said(), 'gone, and pasted once more').toBe(line);
        saved({});
        expect(said(), 'the text that named it is gone').toBeNull();
        edit(doc, '<p>a copy</p>');
        await doc.componentInstance.saveAsCopy();
        httpMock.expectOne(COPY).flush({ path: '/docs/report (copy).ddoc', contentHash: 'c1', ...formats({ cccccccccccc: 1 }) }, { status: 201, statusText: 'Created' });
        expect(said()).toBe(line);
    });

    it('saves naming the version it read, then the version that save answered', () => {
        const doc = open();
        serve();
        edit(doc, '<p>first</p>');
        doc.componentInstance.save();
        const first = httpMock.expectOne(DDOC);
        expect(first.request.method).toBe('PUT');
        expect(first.request.headers.get('If-Match')).toBe('"d1"');
        first.flush({ contentHash: 'd2' });

        edit(doc, '<p>second</p>');
        doc.componentInstance.save();
        const second = httpMock.expectOne(DDOC);
        expect(second.request.headers.get('If-Match')).toBe('"d2"');
        second.flush({ contentHash: 'd3' });
    });

    it('a picture that arrives while a save is on its way is unsaved, and the next save takes it', () => {
        const doc = open();
        serve();
        edit(doc, '<p>text</p>');
        doc.componentInstance.save();
        edit(doc, '<p>text<img src="/a.png"></p>');
        serve();
        doc.detectChanges();
        expect(stored.html).toBe('<p>text</p>');
        expect(doc.componentInstance.dirty()).toBe(true);
        doc.componentInstance.save();
        serve();
        expect(stored.html).toBe('<p>text<img src="/a.png"></p>');
        expect(doc.componentInstance.dirty()).toBe(false);
    });

    it('notes changed while a save is on its way go with the next save, those it stored do not', () => {
        const doc = open();
        serve();
        doc.componentInstance.onFootnoteBodyChange({ id: 1, html: 'one' });
        doc.componentInstance.onFootnoteBodyChange({ id: 2, html: 'two' });
        doc.componentInstance.save();
        const first = httpMock.expectOne(DDOC);
        expect(first.request.body.footnotes).toEqual({ '1': 'one', '2': 'two' });
        doc.componentInstance.onFootnoteBodyChange({ id: 2, html: 'two, changed' });
        doc.componentInstance.onFootnoteRemove(3);
        first.flush({ contentHash: 'd2' });
        expect(doc.componentInstance.dirty()).toBe(true);
        doc.componentInstance.save();
        const second = httpMock.expectOne(DDOC);
        expect(second.request.body.footnotes).toEqual({ '2': 'two, changed', '3': null });
        second.flush({ contentHash: 'd3' });
        expect(doc.componentInstance.dirty()).toBe(false);
        edit(doc, '<p>more</p>');
        doc.componentInstance.save();
        const third = httpMock.expectOne(DDOC);
        expect('footnotes' in third.request.body).toBe(false);
        third.flush({ contentHash: 'd4' });
    });

    it('the paper changed while a save is on its way goes with the next save, and only with that one', () => {
        const doc = open();
        serve();
        const page = { widthTwips: 11906, heightTwips: 16838, margins: { top: 1440, right: 1440, bottom: 1440, left: 1440 } };
        const paper = doc.componentInstance as unknown as { applyDdocPage(patch: object): void; ddocPage: { set(p: object): void } };
        paper.ddocPage.set(page);
        edit(doc, '<p>text</p>');
        doc.componentInstance.save();
        const first = httpMock.expectOne(DDOC);
        expect(first.request.body.sections[0].page).toBeUndefined();
        paper.applyDdocPage({ widthTwips: 12240 });
        first.flush({ contentHash: 'd2' });
        expect(doc.componentInstance.dirty()).toBe(true);
        doc.componentInstance.save();
        const second = httpMock.expectOne(DDOC);
        expect(second.request.body.sections[0].page.widthTwips).toBe(12240);
        second.flush({ contentHash: 'd3' });
        expect(doc.componentInstance.dirty()).toBe(false);
        edit(doc, '<p>more</p>');
        doc.componentInstance.save();
        const third = httpMock.expectOne(DDOC);
        expect(third.request.body.sections[0].page).toBeUndefined();
        third.flush({ contentHash: 'd4' });
    });

    it('a picture that arrives while a copy is being made is unsaved, and goes to the copy', async () => {
        const doc = open();
        serve();
        stored = { html: '<p>someone else</p>', hash: 'd5', deleted: false };
        edit(doc, '<p>mine</p>');
        doc.componentInstance.save();
        serve();
        doc.componentInstance.saveAsCopy();
        await Promise.resolve();
        await Promise.resolve();
        const copy = httpMock.expectOne(COPY);
        edit(doc, '<p>mine<img src="/a.png"></p>');
        copy.flush({ path: '/docs/report (copy).ddoc', contentHash: 'c1' }, { status: 201, statusText: 'Created' });
        expect(doc.componentInstance.dirty()).toBe(true);
        doc.componentInstance.save();
        const next = httpMock.expectOne('/api/v1/document/ddoc/content?path=%2Fdocs%2Freport%20(copy).ddoc');
        expect(next.request.body.sections[0].html).toBe('<p>mine<img src="/a.png"></p>');
        next.flush({ contentHash: 'c2' });
        expect(doc.componentInstance.dirty()).toBe(false);
    });

    it('says which sections of the file are left, in a save, the next one and a copy', async () => {
        const doc = open();
        httpMock.expectOne(DDOC).flush({ ...read('', 'd1'), sections: three });
        const [first, second] = doc.componentInstance.editorContent().match(/<hr[^>]*>/g) ?? [];
        const places = (body: { sections: { html: string; was?: number | null }[] }) => body.sections.map(({ html, was }) => [html, was]);

        edit(doc, `<p>a</p><p>b</p>${second}<p>c</p>`);
        doc.componentInstance.save();
        const save = httpMock.expectOne(DDOC);
        expect(places(save.request.body)).toEqual([['<p>a</p><p>b</p>', 1], ['<p>c</p>', 2]]);
        save.flush({ contentHash: 'd2' });

        edit(doc, `<p>a</p><p>b!</p>${second}<p>c</p>`);
        const hosted = doc.componentInstance.saveOver('d2');
        await Promise.resolve();
        const next = httpMock.expectOne(DDOC);
        expect(places(next.request.body), 'where that version has them').toEqual([['<p>a</p><p>b!</p>', undefined], ['<p>c</p>', undefined]]);
        next.flush({ contentHash: 'd3' });
        await hosted;

        edit(doc, `<p>new</p>${first}<p>b</p>${second}<p>c</p>`);
        doc.componentInstance.saveAsCopy();
        await Promise.resolve();
        await Promise.resolve();
        const copy = httpMock.expectOne(COPY);
        expect(places(copy.request.body)).toEqual([['<p>new</p>', null], ['<p>b</p>', 0], ['<p>c</p>', 1]]);
        copy.flush({ path: '/docs/report (copy).ddoc', contentHash: 'c1' }, { status: 201, statusText: 'Created' });

        edit(doc, `<p>b</p>${second}<p>c</p>`);
        doc.componentInstance.save();
        const last = httpMock.expectOne('/api/v1/document/ddoc/content?path=%2Fdocs%2Freport%20(copy).ddoc');
        expect(places(last.request.body), 'where the copy has them').toEqual([['<p>b</p>', 1], ['<p>c</p>', 2]]);
        last.flush({ contentHash: 'c2' });
    });

    it('a break deleted while a save is on its way: the next save says where the first one left the sections', () => {
        const doc = open();
        httpMock.expectOne(DDOC).flush({ ...read('', 'd1'), sections: three });
        const second = doc.componentInstance.editorContent().match(/<hr[^>]*>/g)?.[1];
        edit(doc, `<p>b</p>${second}<p>c</p>`);
        doc.componentInstance.save();
        const save = httpMock.expectOne(DDOC);
        edit(doc, '<p>c</p>');
        save.flush({ contentHash: 'd2' });
        expect(doc.componentInstance.dirty()).toBe(true);

        doc.componentInstance.save();
        const next = httpMock.expectOne(DDOC);
        expect(next.request.body.sections.map(({ html, was }: { html: string; was?: number }) => [html, was])).toEqual([['<p>c</p>', 1]]);
        next.flush({ contentHash: 'd3' });
        expect(doc.componentInstance.dirty()).toBe(false);
    });

    it('two sessions on one document: the second save is refused, and nothing of either is lost', () => {
        const alice = open();
        const bob = open();
        serve();

        edit(bob, '<p>from Bob</p>');
        bob.componentInstance.save();
        serve();

        edit(alice, '<p>from Alice</p>');
        alice.componentInstance.save();
        serve();
        alice.detectChanges();

        expect(stored.html).toBe('<p>from Bob</p>');
        expect(stored.hash).toBe('d2');
        expect(notice(alice)).toContain('saved by someone else since you opened it');
        expect(alice.componentInstance.editorContent()).toBe('<p>from Alice</p>');
        expect(alice.componentInstance.dirty()).toBe(true);
        expect(saves).toBe(2);
    });

    it('Save as a copy is composed from the version read, never over a file, and the editor then edits the copy', async () => {
        const doc = open();
        serve();
        stored = { html: '<p>someone else</p>', hash: 'd5', deleted: false };
        revisions['d5'] = stored.html;

        edit(doc, '<p>mine</p>');
        doc.componentInstance.save();
        serve();
        doc.detectChanges();
        doc.componentInstance.saveAsCopy();
        await Promise.resolve();
        await Promise.resolve();

        const copy = httpMock.expectOne(COPY);
        expect(copy.request.method).toBe('POST');
        expect(copy.request.headers.get('If-Match'), 'the version the editor read, not the newest').toBe('"d1"');
        expect(copy.request.body.sections[0].html).toBe('<p>mine</p>');
        copy.flush({ path: '/docs/report (copy).ddoc', contentHash: 'c1' }, { status: 201, statusText: 'Created' });
        doc.detectChanges();
        expect(notice(doc)).toBe('');
        expect(stored.html, 'the original is untouched').toBe('<p>someone else</p>');

        edit(doc, '<p>more</p>');
        doc.componentInstance.save();
        const next = httpMock.expectOne('/api/v1/document/ddoc/content?path=%2Fdocs%2Freport%20(copy).ddoc');
        expect(next.request.headers.get('If-Match')).toBe('"c1"');
        next.flush({ contentHash: 'c2' });
    });

    it('a copy refused because the version opened is no longer kept says the server\'s words and the way out', async () => {
        const doc = open();
        serve();
        stored = { html: '<p>someone else</p>', hash: 'd5', deleted: false };
        revisions['d5'] = stored.html;
        const error = vi.spyOn(TestBed.inject(ToastService), 'error').mockImplementation(() => undefined);

        edit(doc, '<p>mine</p>');
        doc.componentInstance.save();
        serve();
        doc.detectChanges();
        doc.componentInstance.saveAsCopy();
        await Promise.resolve();
        await Promise.resolve();

        httpMock.expectOne(COPY).flush({
            type: '/errors/document/version-not-kept',
            title: 'Version not kept',
            status: 410,
            detail: 'The version you opened is no longer kept, so no copy can be made from it. Open the document again to copy it.',
        }, { status: 410, statusText: 'Gone' });
        expect(error).toHaveBeenCalledExactlyOnceWith(
            'The version you opened is no longer kept, so no copy can be made from it. Open the document again to copy it.',
            'Download as .docx keeps your edits.',
        );
    });

    it('a document deleted since it was opened: said, no copy offered, and nothing is made again', () => {
        const doc = open();
        serve();
        stored.deleted = true;

        edit(doc, '<p>late edit</p>');
        doc.componentInstance.save();
        serve();
        doc.detectChanges();

        expect(notice(doc)).toContain('deleted since you opened it');
        expect(notice(doc)).toContain('Download as .docx keeps your edits');
        expect(notice(doc)).not.toContain('Save as a copy');
        doc.componentInstance.save();
        httpMock.expectNone(DDOC);
        httpMock.expectNone(COPY);
        expect(doc.componentInstance.editorContent()).toBe('<p>late edit</p>');
    });

    it('a read that names no version: nothing is saved over the document, and no copy can be made of it', () => {
        const doc = open();
        httpMock.expectOne(DDOC).flush(read('<p>opening text</p>', null));
        doc.detectChanges();
        expect(notice(doc)).toContain('could not be read');

        edit(doc, '<p>mine</p>');
        doc.componentInstance.save();
        httpMock.expectNone(DDOC);
        httpMock.expectNone(COPY);
    });
});

/**
 * A page saved with files a visitor with no account may not read says so, naming them: the save answer lists
 * them (`hiddenFromVisitors`), and the dialog warns instead of saying a plain "Saved". A save whose answer lists
 * none, or a server that sends no list, says "Saved" as before.
 */
describe('DtmplEditorDialogComponent -- files visitors will not see', () => {
    const PATH = '/pages/about.html/en.dtmpl';
    const URL = 'https://api.test/vfs/content?path=%2Fpages%2Fabout.html%2Fen.dtmpl';
    let httpMock: HttpTestingController;
    let toast: { success: Mock; error: Mock; warning: Mock };

    beforeEach(() => {
        toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
        configure({ id: 'n1', path: PATH, name: 'en.dtmpl', mimeType: 'text/x-dtmpl', permissions: { write: true } },
            { input: () => Promise.resolve(null) }, () => true, toast);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    function saveAnswered(answer: object): void {
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();
        httpMock.expectOne(r => r.url === URL && r.method === 'GET').flush({ content: '<p>text</p>', contentHash: 'v1' });
        fixture.detectChanges();
        fixture.componentInstance.onContentChange('<p>text with a picture</p>');
        fixture.componentInstance.save();
        httpMock.expectOne(r => r.url === URL && r.method === 'PUT').flush(answer);
    }

    it('warns, naming the files, when the answer lists some', () => {
        saveAnswered({
            contentHash: 'v2',
            hiddenFromVisitors: [{ reference: 'm-1', name: 'photo.jpg' }, { reference: '/media/private/plan.png', name: 'plan.png' }],
        });

        expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
            "Saved. 2 files on this page are private, so visitors won't see them: photo.jpg, plan.png.", 'en.dtmpl');
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('the control: an empty list says Saved, and nothing else', () => {
        saveAnswered({ contentHash: 'v2', hiddenFromVisitors: [] });

        expect(toast.success).toHaveBeenCalledExactlyOnceWith('Saved', 'en.dtmpl');
        expect(toast.warning).not.toHaveBeenCalled();
    });

    it('a server that sends no list says Saved, as before', () => {
        saveAnswered({ contentHash: 'v2' });

        expect(toast.success).toHaveBeenCalledExactlyOnceWith('Saved', 'en.dtmpl');
        expect(toast.warning).not.toHaveBeenCalled();
    });
});

/**
 * A kept fragment (what the editor cannot change, kept as it came) leaves the document only when the person says so:
 * its Remove asks first, as a danger action naming it; on yes the editor removes it, on no nothing happens.
 */
describe('DtmplEditorDialogComponent -- removing a kept fragment asks first', () => {
    let open: Mock;
    let remove: Mock;

    function dialogAnswering(yes: boolean): DtmplEditorDialogComponent {
        configure({ id: 'n1', path: '/docs/Offer.ddoc', name: 'Offer.ddoc', mimeType: 'application/x-ddoc', permissions: { write: true } },
            { input: () => Promise.resolve(null) }, () => true);
        open = vi.fn().mockReturnValue(of(yes));
        // The module is already in use (configure reads the store): the provided stub is given its open() in place.
        (TestBed.inject(ConfirmDialogService) as unknown as { open: Mock }).open = open;
        const component = TestBed.createComponent(DtmplEditorDialogComponent).componentInstance;
        remove = vi.fn().mockReturnValue(true);
        (component as unknown as { editor: () => { removeKeptFragment: Mock } }).editor = () => ({ removeKeptFragment: remove });
        return component;
    }

    it('asks, naming it, and removes it on yes', () => {
        dialogAnswering(true).onKeptRemove({ id: 'k1', label: 'Chart: Sales' });
        expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Remove "Chart: Sales"?', danger: true, confirmLabel: 'Remove' }));
        expect(remove).toHaveBeenCalledExactlyOnceWith('k1');
    });

    it('the control: on no, nothing is removed', () => {
        dialogAnswering(false).onKeptRemove({ id: 'k1', label: 'Chart: Sales' });
        expect(open).toHaveBeenCalledTimes(1);
        expect(remove).not.toHaveBeenCalled();
    });
});

/**
 * A .docx edited in place reads through its own endpoint; read afresh (no part of ours, or a
 * stale one), the dialog says what could not be kept editable; read from our own part, it says nothing.
 */
describe('DtmplEditorDialogComponent -- a .docx says what could not be kept', () => {
    const URL = '/api/v1/document/docx/content?path=%2Fdocs%2FOffer.docx';
    let httpMock: HttpTestingController;

    beforeEach(() => {
        configure({ id: 'n1', path: '/docs/Offer.docx', name: 'Offer.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', permissions: { write: true } },
            { input: () => Promise.resolve(null) }, () => true);
        httpMock = TestBed.inject(HttpTestingController);
    });

    function opened(answer: object): DtmplEditorDialogComponent {
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();
        httpMock.expectOne(r => r.url === URL && r.method === 'GET').flush({ sections: [], contentHash: 'v1', ...answer });
        fixture.detectChanges();
        return fixture.componentInstance;
    }

    it('read afresh: lists the losses, highest count first', () => {
        const d = opened({ source: 'from-package', losses: [
            { what: 'Text box', count: 1, reason: 'a save from the editor drops it', kept: false },
            { what: 'Chart', count: 2, reason: 'kept, not editable here', kept: true },
        ] });
        expect(d.isDdoc()).toBe(true);
        expect(d.losses()).toEqual(['Chart ×2: kept as they are, not editable here', 'Text box: a save from the editor drops it']);
    });

    it('the control: read from our own part, nothing is listed', () => {
        const d = opened({ source: 'from-part', losses: [{ what: 'Chart', count: 2, kept: true }] });
        expect(d.losses()).toEqual([]);
    });
});

/** Which tools a file opens with: a Word file Word's own (`word`), a template the document builder, other text the admin's. */
describe('DtmplEditorDialogComponent -- the profile a file opens with', () => {
    afterEach(() => TestBed.resetTestingModule());
    const profileOf = (node: Record<string, unknown>): { profile: string; paged: boolean } => {
        TestBed.resetTestingModule();
        configure({ id: 'n1', permissions: { write: true }, ...node }, { input: () => Promise.resolve(null) }, () => true);
        // Only which profile it opens with is read here: the paper a template asks for answers nothing.
        Object.assign(TestBed.inject(DocumentPageSizeService), { fetch: () => NEVER });
        const dialog = TestBed.createComponent(DtmplEditorDialogComponent).componentInstance;
        return { profile: dialog.profileName(), paged: dialog.paged() };
    };

    it('a .docx and a .dotx open with the Word tools, paged; a template with the document builder; a plain body with the admin tools', () => {
        expect(profileOf({ path: '/docs/Offer.docx', name: 'Offer.docx', mimeType: DOCX_MIME })).toEqual({ profile: 'word', paged: true });
        expect(profileOf({ path: '/docs/Letter.DOTX', name: 'Letter.DOTX', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template' }).profile).toBe('word');
        expect(profileOf({ path: '/site/.templates/invoice.dtmpl', name: 'invoice.dtmpl', mimeType: 'text/x-dtmpl' })).toEqual({ profile: 'document-builder', paged: true });
        expect(profileOf({ path: '/site/blocks/hero.dtmpl', name: 'hero.dtmpl', mimeType: 'text/x-dtmpl' })).toEqual({ profile: 'admin', paged: false });
    });
});

