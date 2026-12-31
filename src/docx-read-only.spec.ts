import { NgTemplateOutlet } from '@angular/common';
import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { Directive, inject, input, NO_ERRORS_SCHEMA, type OnInit, signal, type Signal, TemplateRef, ViewContainerRef, type WritableSignal } from '@angular/core';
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
import { DDOC_DOCUMENT_MIME } from './ddoc-document.service';
import { DocumentPageSizeService } from './document-page-size.service';
import { DocumentPreviewService } from './document-preview.service';

/** Stands for the editor's tabs: draws what is put on one, and says on which. */
@Directive({ selector: 'ng-template[cmsEditorTool]', standalone: true })
class ToolOnATabDirective implements OnInit {
    readonly tab = input.required<string>({ alias: 'cmsEditorTool' });
    private readonly place = inject(ViewContainerRef);
    private readonly template = inject<TemplateRef<unknown>>(TemplateRef);
    ngOnInit(): void {
        const view = this.place.createEmbeddedView(this.template);
        view.detectChanges();
        for (const node of view.rootNodes) if (node instanceof HTMLElement) node.dataset['tab'] = this.tab();
    }
}

const PATH = '/docs/Desserts.docx';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const WHY = 'This document has floating tables. Editing here would move them, so it opens read-only.';

/**
 * A Word file the server opens read-only (it holds floating objects a save here cannot yet keep): the editor says the
 * server's sentence above the page, edits nothing and offers no Save; drawn in a host, it tells the host why instead of
 * registering a save. Built over stubs; the editor surface is not rendered.
 */
describe('DtmplEditorDialogComponent -- a .docx the server opens read-only', () => {
    let http: HttpTestingController;
    let host: { readOnly: WritableSignal<boolean>; changed: Mock; refused: Mock; register: Mock; offer?: Mock } | null;

    function open(readOnlyReason: string | null, hosted: boolean, placed: string[] = [], reading = false, offer?: Mock, path = PATH, more: object = {}) {
        host = hosted ? { readOnly: signal(reading), changed: vi.fn(), refused: vi.fn(), register: vi.fn(), ...(offer ? { offer } : {}) } : null;
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule, DtmplEditorDialogComponent, NgxsModule.forRoot([AppConfigState])],
            providers: [
                {
                    provide: DIALOG_DATA,
                    useValue: { node: { id: 'n1', path, name: path.split('/').pop(), mimeType: path.endsWith('.ddoc') ? DDOC_DOCUMENT_MIME : DOCX, permissions: { write: true } } },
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
        TestBed.overrideComponent(DtmplEditorDialogComponent, { set: { imports: [NgTemplateOutlet, ToolOnATabDirective], schemas: [NO_ERRORS_SCHEMA] } });
        TestBed.inject(Store).reset({ appConfig: { loaded: true, config: { manifest: {} } } });
        http = TestBed.inject(HttpTestingController);
        const fixture = TestBed.createComponent(DtmplEditorDialogComponent);
        fixture.detectChanges();
        for (const req of http.match(r => r.method === 'GET' && r.urlWithParams.endsWith(`/content?path=${encodeURIComponent(path)}`))) {
            req.flush({ sections: [], footnotes: {}, contentHash: 'v1', source: 'from-package', losses: [], readOnlyReason, placed, ...more });
        }
        fixture.detectChanges();
        return fixture;
    }

    const el = (f: ReturnType<typeof open>): HTMLElement => f.nativeElement as HTMLElement;
    const saveButton = (f: ReturnType<typeof open>): HTMLButtonElement | undefined =>
        (Array.from(el(f).querySelectorAll('button')) as HTMLButtonElement[]).find(b => /Save/.test(b.textContent ?? ''));

    it("hands the editor the file's tab stops and its own font, and nothing where the file states none", () => {
        const given = (f: ReturnType<typeof open>): unknown[] => {
            const editor = el(f).querySelector('coolms-editor') as unknown as Record<string, unknown>;
            return [editor['paragraphStyles'], editor['defaultTabStop'], editor['documentDefaults']];
        };
        const styles = [{ id: 'Normal', name: 'Normal', default: true, tabs: 'left:6816' }];
        const defaults = { fontFamily: 'Calibri', fontSizePt: 11 };
        const stated = { paragraphStyles: styles, defaultTabStop: 567, documentDefaults: defaults };
        expect(given(open(null, false, [], false, undefined, PATH, stated))).toEqual([styles, 567, defaults]);
        TestBed.resetTestingModule();
        expect(given(open(null, false))).toEqual([[], null, null]);
    });

    it('does not call a Word file a stored text: the server keeps what the editor has no unit for', () => {
        const editor = el(open(null, false)).querySelector('coolms-editor') as unknown as { contentAdapter?: unknown };
        expect(editor.contentAdapter).toBeNull();
    });

    it('hands its commands to a host that draws them, and draws no row of its own', () => {
        const offer = vi.fn();
        const f = open(null, true, [], false, offer);
        expect(el(f).querySelector('.dtmpl-editor-dialog__header')).toBeNull();
        const commands = offer.mock.calls[0]![0] as Signal<readonly HostedCommand[]>;
        expect(commands(), 'edited, its tools stand on the tabs').toEqual([]);
        host!.readOnly.set(true);
        expect(commands().map(c => [c.place, c.label])).toEqual([['more', 'Footnotes']]);
        commands().find(c => c.id === 'footnotes')!.run();
        expect(commands().find(c => c.id === 'footnotes')!.label).toBe('Hide footnotes');
    });

    it('hands a host the downloads of a document the server makes files of', () => {
        const offer = vi.fn();
        const f = open(null, true, [], false, offer, '/docs/Offer.ddoc');
        const commands = offer.mock.calls[0]![0] as Signal<readonly HostedCommand[]>;
        expect(commands().map(c => [c.place, c.label])).toEqual([
            ['download', 'Download as Word'], ['download', 'Download as PDF'],
        ]);
        f.componentInstance.downloading.set(true);
        expect(commands()[0]!.disabledReason).toBe('The file is being prepared.');
    });

    it('puts the paper on Layout and the footnotes on View while the document is edited, and has no strip under it', () => {
        const f = open(null, true, [], false, vi.fn());
        const dialog = f.componentInstance as unknown as Record<'ddocPage' | 'ddocPaper', WritableSignal<unknown>>;
        dialog.ddocPaper.set({ sizes: [{ value: 'a4', label: 'A4' }], orientations: [{ value: 'portrait', label: 'Portrait' }], margins: [{ value: 'normal', label: 'Normal' }] });
        dialog.ddocPage.set({ widthTwips: 11906, heightTwips: 16838, orientation: 'portrait', preset: 'a4', marginPreset: 'normal', margins: { top: 1440, right: 1440, bottom: 1440, left: 1440 } });
        f.detectChanges();
        const tools = (): string[] => Array.from(el(f).querySelectorAll<HTMLElement>('[data-tab]')).map(t => `${t.dataset['tab']} ${t.dataset['test']}`);
        expect(tools()).toEqual(['layout page-size', 'layout page-orientation', 'layout page-margins', 'view document-footnotes']);
        expect(el(f).querySelector('.dtmpl-editor-dialog__footer')).toBeNull();
        expect(el(f).querySelector('app-ddoc-footnotes-panel')).toBeNull();
        el(f).querySelector<HTMLElement>('[data-test="document-footnotes"]')!.click();
        f.detectChanges();
        expect(el(f).querySelector('app-ddoc-footnotes-panel')).not.toBeNull();

        host!.readOnly.set(true);
        f.detectChanges();
        expect(tools(), 'read, it is not changed').toEqual([]);
        expect(el(f).querySelector('.dtmpl-editor-dialog__footer')).toBeNull();
    });

    /** What the editor offers to do with the document beside saving it, and what a refused save says and asks for. */
    const offered = (path: string): Record<string, unknown> => {
        const f = open(null, false, [], false, undefined, path);
        const seen = (test: string): boolean => el(f).querySelector(`[data-test="${test}"]`) !== null;
        const download = seen('document-download'), below = seen('document-side-by-side');
        f.componentInstance.sheet.set({ widthTwips: 11906, heightTwips: 16838 } as never);
        f.detectChanges();
        const beside = seen('document-side-by-side');
        f.componentInstance.onContentChange('<p>mine</p>');
        f.componentInstance.save();
        http.expectOne(r => r.method === 'PUT').flush(null, { status: 412, statusText: 'Precondition Failed' });
        f.detectChanges();
        const notice = (el(f).querySelector('.dtmpl-editor-dialog__notice')?.textContent ?? '').replace(/\s+/g, ' ');
        return { download, below, beside, copy: notice.includes('Save as a copy'), keep: /(Download as \.docx|Copy the text)[^.]*(\.docx[^.]*)?\./.exec(notice)?.[0] ?? null };
    };

    it.each(['/docs/Desserts.docx', '/docs/Letter.dotx'])('offers no download, preview or copy of a Word file: the server makes none (%s)', path => {
        expect(offered(path)).toEqual({ download: false, below: false, beside: false, copy: false, keep: 'Copy the text you want to keep before you reload or close.' });
    });

    it('the control: a document the server makes files of keeps all of them', () => {
        expect(offered('/docs/Offer.ddoc')).toEqual({ download: true, below: true, beside: true, copy: true, keep: null });
    });

    it('a Word file that cannot be saved over asks for no copy either: it says how the text is kept', async () => {
        const f = open(null, false);
        f.componentInstance.notice.set('changed');
        f.componentInstance.save();
        await f.componentInstance.saveAsCopy();
        expect(http.match(r => r.method !== 'GET')).toEqual([]);
        expect(TestBed.inject(ToastService).error).toHaveBeenCalledWith(
            'No copy can be made of this document here', 'Copy the text you want to keep before you reload or close.');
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
