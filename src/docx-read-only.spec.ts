import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { NO_ERRORS_SCHEMA, signal, type Signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { NgxsModule, Store } from '@ngxs/store';
import { of } from 'rxjs';
import { AppConfigState, ErrorHandlerService } from '@coolms/core-angular';
import {
    AuthoringContextService, ConfirmDialogService, EDITOR_HOST, NativeDialogService, ToastService,
    UnsavedChangesService, VfsWriteAccessService, type HostedCommand,
} from '@coolms/ui-angular';
import { DtmplEditorDialogComponent } from './dtmpl-editor-dialog.component';
import { DocumentPageSizeService } from './document-page-size.service';
import { DocumentPreviewService } from './document-preview.service';

const PATH = '/docs/Desserts.docx';
const READ = '/api/v1/document/docx/content?path=%2Fdocs%2FDesserts.docx';
const WHY = 'This document has floating tables. Editing here would move them, so it opens read-only.';

/**
 * A Word file the server opens read-only (it holds floating objects a save here cannot yet keep): the editor says the
 * server's sentence above the page, edits nothing and offers no Save; drawn in a host, it tells the host why instead of
 * registering a save. Built over stubs; the editor surface is not rendered.
 */
describe('DtmplEditorDialogComponent -- a .docx the server opens read-only', () => {
    let http: HttpTestingController;
    let host: { readOnly: WritableSignal<boolean>; changed: Mock; refused: Mock; register: Mock; offer?: Mock } | null;

    function open(readOnlyReason: string | null, hosted: boolean, placed: string[] = [], reading = false, offer?: Mock) {
        host = hosted ? { readOnly: signal(reading), changed: vi.fn(), refused: vi.fn(), register: vi.fn(), ...(offer ? { offer } : {}) } : null;
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule, DtmplEditorDialogComponent, NgxsModule.forRoot([AppConfigState])],
            providers: [
                {
                    provide: DIALOG_DATA,
                    useValue: { node: { id: 'n1', path: PATH, name: 'Desserts.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', permissions: { write: true } } },
                },
                ...(hosted ? [{ provide: EDITOR_HOST, useValue: host }] : [{ provide: DialogRef, useValue: { close: vi.fn(), disableClose: false } }]),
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
        for (const req of http.match(r => r.method === 'GET' && r.urlWithParams.endsWith(READ))) {
            req.flush({ sections: [], footnotes: {}, contentHash: 'v1', source: 'from-package', losses: [], readOnlyReason, placed });
        }
        fixture.detectChanges();
        return fixture;
    }

    const el = (f: ReturnType<typeof open>): HTMLElement => f.nativeElement as HTMLElement;
    const saveButton = (f: ReturnType<typeof open>): HTMLButtonElement | undefined =>
        (Array.from(el(f).querySelectorAll('button')) as HTMLButtonElement[]).find(b => /Save/.test(b.textContent ?? ''));

    it('hands its commands to a host that draws them, and draws no row of its own', () => {
        const offer = vi.fn();
        const f = open(null, true, [], false, offer);
        expect(el(f).querySelector('.dtmpl-editor-dialog__header')).toBeNull();
        const commands = offer.mock.calls[0]![0] as Signal<readonly HostedCommand[]>;
        expect(commands().map(c => [c.place, c.label])).toEqual([
            ['download', 'Download as Word'], ['download', 'Download as PDF'], ['more', 'Footnotes'], ['more', 'Page setup'],
        ]);
        commands().find(c => c.id === 'footnotes')!.run();
        expect(commands().find(c => c.id === 'footnotes')!.label).toBe('Hide footnotes');
        f.componentInstance.downloading.set(true);
        expect(commands()[0]!.disabledReason).toBe('The file is being prepared.');
    });

    it('keeps its own row as a dialog, and in a host that draws no commands', () => {
        expect(el(open(null, false)).querySelector('.dtmpl-editor-dialog__header')).not.toBeNull();
        TestBed.resetTestingModule();
        expect(el(open(null, true)).querySelector('.dtmpl-editor-dialog__header')).not.toBeNull();
    });

    beforeEach(() => localStorage.removeItem('coolms.docx.placed-seen'));
    afterEach(() => {
        http.match(() => true);
        TestBed.resetTestingModule();
    });

    it("says the server's sentence above the page and offers no Save, even after an edit", () => {
        const f = open(WHY, false);
        expect(el(f).querySelector('[data-test="docx-read-only"]')?.textContent).toContain(WHY);
        f.componentInstance.onContentChange('<p>an edit</p>');
        f.detectChanges();
        expect(saveButton(f)?.disabled).toBe(true);
        f.componentInstance.save();
        expect(http.match(r => r.method === 'PUT')).toEqual([]);
    });

    it('drawn in a host, tells the host why and registers no save', () => {
        open(WHY, true);
        expect(host!.refused).toHaveBeenCalledWith(WHY);
        expect(host!.register).not.toHaveBeenCalled();
    });

    it('drawn in a host, leaves the sentence to the host\'s bar: never the same words twice', () => {
        expect(el(open(WHY, true)).textContent).not.toContain(WHY);
    });

    it('a file with floating tables opens for editing, with one line, the first time', () => {
        const f = open(null, true, ['tables']);
        expect(host!.register).toHaveBeenCalledTimes(1);
        expect(el(f).querySelector('[data-test="docx-placed"]')?.textContent?.trim()).toBe('Floating tables may move when you edit.');
        http.match(() => true);
        TestBed.resetTestingModule();
        expect(el(open(null, true, ['tables'])).querySelector('[data-test="docx-placed"]')).toBeNull();
    });

    it('while the file is only read the line waits, and comes with the first edit mode', () => {
        const f = open(null, true, ['tables'], true);
        expect(el(f).querySelector('[data-test="docx-placed"]')).toBeNull();
        host!.readOnly.set(false);
        f.detectChanges();
        expect(el(f).querySelector('[data-test="docx-placed"]')?.textContent).toContain('may move when you edit');
    });

    it('says only why it is read only where it is, and nothing about moving', () => {
        expect(el(open(WHY, false, ['tables', 'textBoxes'])).querySelector('[data-test="docx-placed"]')).toBeNull();
    });

    it('with no reason, opens editable as before', () => {
        const f = open(null, true);
        expect(el(f).querySelector('[data-test="docx-read-only"]')).toBeNull();
        expect(host!.register).toHaveBeenCalledTimes(1);
        expect(host!.refused).not.toHaveBeenCalled();
    });
});
