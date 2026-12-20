import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FileEditorRegistry, type VfsNodeDto } from '@coolms/ui-angular';
import { DOCX_MIME, DOTX_MIME } from './ddoc-document.service';
import { DtmplEditorDialogComponent } from './dtmpl-editor-dialog.component';
import { provideDtmplEditors } from './provide-dtmpl-editors';

/**
 * The registration, RUN. This is the whole seam between a host and this
 * package: the dialog reaches a user only if the file-editor registry answers
 * for the two mimes, and until this file existed the registration lived in the
 * admin's `app.config.ts` where no spec could see it either.
 *
 * `FileEditorRegistry` is static, so the registry survives the TestBed; the
 * assertions read what the initializer put there.
 */
describe('provideDtmplEditors', () => {
    beforeEach(async () => {
        TestBed.configureTestingModule({ providers: [provideDtmplEditors()] });
        // Initializers run when the application injector is created.
        await TestBed.inject(ApplicationInitStatus).donePromise;
    });

    /** A file node as the file manager hands one to the registry. */
    const file = (mimeType: string): VfsNodeDto => ({ mimeType, type: 'file', name: 'x', path: '/x' } as VfsNodeDto);

    it('answers for a dtmpl body with the dialog, and no longer for a .ddoc (decided 2026-12-18)', () => {
        expect(FileEditorRegistry.resolve(file('text/x-dtmpl'))?.component).toBe(DtmplEditorDialogComponent);
        expect(FileEditorRegistry.hasEditorForMime('application/x-coolms-document+json')).toBe(false);
    });

    it('answers for a Word document and a Word template, edited in place by the same dialog', () => {
        expect(FileEditorRegistry.resolve(file(DOCX_MIME))?.component).toBe(DtmplEditorDialogComponent);
        expect(FileEditorRegistry.resolve(file(DOTX_MIME))?.component).toBe(DtmplEditorDialogComponent);
        expect(FileEditorRegistry.hasEditorForMime(DOCX_MIME)).toBe(true);
        expect(FileEditorRegistry.hasEditorForMime(DOTX_MIME)).toBe(true);
    });

    it('registers the Word types EXACTLY, because their wildcard resolves to nothing', () => {
        // `application/*` is what the registry would fall back to, and nothing registers it.
        expect(FileEditorRegistry.hasEditorForMime('application/*')).toBe(false);
    });
});
