import { makeEnvironmentProviders, provideAppInitializer, type EnvironmentProviders } from '@angular/core';
import { FileEditorRegistry } from '@coolms/ui-angular';
import { DOCX_MIME, DOTX_MIME } from './ddoc-document.service';
import { DtmplEditorDialogComponent } from './dtmpl-editor-dialog.component';

/**
 * Registers this package's dialog as the file editor for the DTMPL formats.
 *
 * `text/x-dtmpl` - a template body, standalone or a variant. The registry
 * resolves an exact mime before the `text/*` wildcard, so this wins over the
 * code editor a host registers for text.
 *
 * A Word document and a Word template (`.docx`, `.dotx`) - edited in place, the file keeping its format: the
 * dialog reads and saves them through the .docx endpoints, and what it cannot edit stays in the file as it is. The
 * EXACT registration is required, not decoration: the registry's wildcard fallback is the mime's first segment plus
 * `/*` - `application/*` - which nothing registers.
 *
 * An initializer rather than a module side effect: a registration that runs on
 * import happens when the bundler decides, which is the difference between a
 * file opening in this editor and opening in the code editor.
 */
export function provideDtmplEditors(): EnvironmentProviders {
    return makeEnvironmentProviders([
        provideAppInitializer(() => {
            FileEditorRegistry.register('text/x-dtmpl', { component: DtmplEditorDialogComponent });
            FileEditorRegistry.register(DOCX_MIME, { component: DtmplEditorDialogComponent });
            FileEditorRegistry.register(DOTX_MIME, { component: DtmplEditorDialogComponent });
        }),
    ]);
}
