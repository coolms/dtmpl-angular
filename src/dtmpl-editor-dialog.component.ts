import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    afterNextRender,
    computed,
    effect,
    inject,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Store } from '@ngxs/store';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, debounceTime, firstValueFrom, map, of, switchMap } from 'rxjs';
import { AuthoringContextDto, AuthoringContextService, CmsContextFrameComponent, ConfirmDialogService, NativeDialogService, ToastService, VfsWriteAccessService, UnsavedChangesService, VfsNodeDto } from '@coolms/ui-angular';
import { CoolmsEditorComponent, type KeptRemoveRequest, type PageGeometry, type PlaceInText } from '@coolms/editor-angular';
import { CmsSplitButtonComponent, EDITOR_HOST, EDITOR_PLACES, HostedSaveRefused, type EditorPlaceWidth, type HostedCommand, type HostedCopy } from '@coolms/ui-angular';
import {
    DDOC_CUSTOM_SIZE,
    DDOC_DOCUMENT_MIME,
    canLeaveTheEditor, isEditedAsDocx,
    lossLines,
    FORMATS_NOT_SAVED,
    moreFormats,
    pictureLines,
    stillRead,
    type UnknownFormat,
    type DocumentSaved,
    DdocDocumentService,
    referencedFootnoteIds,
    sectionsDisagreeOnPaper,
    type DdocFootnoteEdits,
    type DdocPage,
    type DdocPaperCatalog,
    type DdocPaperSize,
    type DdocPayload,
    type DocxRead, defaultTabStopOf, documentDefaultsOf, type OfferedParagraphStyle, paragraphStylesOf } from './ddoc-document.service';
import {
    DocumentPageSizeService,
    type DocumentPageSizeDto,
    type DocumentPageSizeOption,
} from './document-page-size.service';
import { DocumentPreviewService } from './document-preview.service';
import { PdfViewerComponent } from '@coolms/pdf-angular';
import { DdocFootnotesPanelComponent } from './ddoc-footnotes-panel.component';
import { AS_STORED, DTMPL_CONTENT_ADAPTER } from './dtmpl-content-adapter';
import { firstTimePlaced, placedLine } from './placed-things';
import { SectionPlaces, type DdocSectionSent } from './section-places';
import { HiddenFromVisitorsFile, hiddenFromVisitorsMessage, hiddenFromVisitorsOf } from './hidden-from-visitors';
import {
    AppConfigState, CmsLoaderComponent, FloatingMenus, declaredTypeOf, ErrorHandlerService, refusalWords,
} from '@coolms/core-angular';

/** Narrower than this many pixels, the window is a phone's. */
const NARROW_PX = 640;

/** The edits a save took: the text, the document's paper, and the notes edited or removed since the last save. */
interface SentEdits {
    readonly html: string;
    readonly page: DdocPage | null;
    readonly notes: Readonly<Record<string, string | null>>;
}

const ORIGINAL_GONE = '/errors/document/original-gone';
/** The declared refusals of a .ddoc copy that mean no copy can be made from the original at all. */
const NO_COPY_FROM_ORIGINAL: readonly string[] = [ORIGINAL_GONE, '/errors/document/version-not-kept'];

/**
 * Generic body-editor for `.dtmpl` VFS files (variants and standalone).
 *
 * Uses the same `<coolms-editor>` bridge as PageEditor - the dtmpl <-> HTML
 * translation lives in `DtmplContentAdapter`, so this dialog is a thin
 * read-content / show-editor / save-content shell with no widget knowledge.
 *
 * Resolution order in `FileEditorRegistry` puts the exact mime
 * (`text/x-dtmpl`) ahead of the `text/*` wildcard, so dbl-clicking a
 * `.dtmpl` file lands here instead of the CodeMirror editor.
 */
@Component({
    selector: 'app-dtmpl-editor-dialog',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CoolmsEditorComponent, CmsContextFrameComponent, PdfViewerComponent, FormsModule,
        CmsLoaderComponent, DdocFootnotesPanelComponent, NgTemplateOutlet, CdkConnectedOverlay, CdkOverlayOrigin, CmsSplitButtonComponent,
    ],
    template: `
        <div class="dtmpl-editor-dialog" [class.dtmpl-editor-dialog--fullscreen]="fullscreen()"
             [class.dtmpl-editor-dialog--hosted]="host !== null"
             [class.dtmpl-editor-dialog--narrow]="narrow()"
             [attr.inert]="host !== null && saving() ? '' : null">
            @if (narrow()) {
            <!-- Page setup of a narrow screen opens here: at the top, at the end. -->
            <span class="dtmpl-editor-dialog__options-origin" cdkOverlayOrigin #optionsOrigin="cdkOverlayOrigin"></span>
            <ng-template cdkConnectedOverlay
                         [cdkConnectedOverlayOrigin]="optionsOrigin"
                         [cdkConnectedOverlayOpen]="optionsOpen()"
                         [cdkConnectedOverlayPositions]="optionsPositions"
                         [cdkConnectedOverlayPush]="true"
                         [cdkConnectedOverlayViewportMargin]="8"
                         [cdkConnectedOverlayHasBackdrop]="true"
                         cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
                         (backdropClick)="optionsOpen.set(false)"
                         (detach)="optionsOpen.set(false)"
                         (overlayKeydown)="onOptionsKey($event)">
                <div class="dtmpl-editor-dialog__options" role="group" aria-label="Page setup" data-test="page-setup-panel">
                    <ng-container *ngTemplateOutlet="paper" />
                </div>
            </ng-template>

            }

            <!-- In a host page that draws the commands in its own bar there is no row here. -->
            @if (ownHeader) {
            <div class="dtmpl-editor-dialog__header">
                <span class="dtmpl-editor-dialog__title">
                    <i class="bi bi-file-earmark-code"></i>
                    {{ fileName() }}
                </span>
                <div class="dtmpl-editor-dialog__actions">
                    @if (dirty()) {
                        <span class="dtmpl-editor-dialog__dirty">unsaved changes</span>
                    }
                    @if (!narrow() && downloads().length > 0) {
                        <cms-split-button label="Download" menuLabel="Download" [menuOnly]="true" data-test="document-download"
                                          [items]="downloads()" (chosen)="runCommand($event)" />
                    }
                    @if (host === null) {
                        <button class="cms-btn cms-btn-sm" title="Toggle fullscreen"
                                (click)="fullscreen.set(!fullscreen())">
                            <i class="bi"
                               [class.bi-fullscreen]="!fullscreen()"
                               [class.bi-fullscreen-exit]="fullscreen()"></i>
                        </button>
                    }
                    @if (narrow() && commands().length > 0) {
                        <cms-split-button label="" menuLabel="More" menuIcon="bi-three-dots" [menuOnly]="true" data-test="document-more"
                                          [items]="commands()" (chosen)="runCommand($event)" />
                    }
                    @if (host === null) {
                        <button class="cms-btn cms-btn-sm" (click)="close()">
                            <i class="bi bi-x-lg"></i>
                        </button>
                    }
                </div>
            </div>
            }

            @if (notice(); as n) {
                <div class="dtmpl-editor-dialog__notice" role="alert">
                    <i class="bi bi-exclamation-triangle"></i>
                    <span>
                        @switch (n) {
                            @case ('changed') { This file was saved by someone else since you opened it. Your edits are still here, and nothing of theirs was overwritten. }
                            @case ('deleted') { This file was deleted since you opened it. Your edits are still here; saving cannot make it again. }
                            @case ('unversioned') { The version of this file could not be read, so it cannot be saved over. Your edits are still here. }
                            @case ('unreadable') { This file could not be read, so it cannot be edited here. }
                        }
                    </span>
                    <span class="dtmpl-editor-dialog__notice-actions">
                        @if (n !== 'deleted') {
                            <button class="cms-btn cms-btn-sm" type="button" (click)="reload()">Reload</button>
                        }
                        @if (n !== 'unreadable' && copyable()) {
                            <button class="cms-btn cms-btn-sm cms-btn-primary" type="button" (click)="saveAsCopy()">Save as a copy</button>
                        } @else if (n !== 'unreadable') {
                            <span data-test="keep-your-edits">{{ keepEdits() }}</span>
                        }
                    </span>
                </div>
            }

            @if (placed(); as line) {
                <div class="dtmpl-editor-dialog__losses" role="status" data-test="docx-placed">
                    <i class="bi bi-info-circle" aria-hidden="true"></i>
                    <div>{{ line }}</div>
                    <button type="button" class="cms-btn cms-btn-sm" aria-label="Close this note" title="Close"
                            (click)="placed.set(null)"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
                </div>
            }

            <!-- Drawn in a host page, its bar says why: never the same words in two places. -->
            @if (host === null && readOnlyReason(); as why) {
                <div class="dtmpl-editor-dialog__losses" role="status" data-test="docx-read-only">
                    <i class="bi bi-lock" aria-hidden="true"></i>
                    <div>{{ why }}</div>
                </div>
            }

            @if (losses().length > 0) {
                <div class="dtmpl-editor-dialog__losses" role="status" data-test="docx-losses">
                    <i class="bi bi-info-circle" aria-hidden="true"></i>
                    <div>
                        <div>This file was read afresh, and not everything in it can be edited here:</div>
                        <ul>
                            @for (line of losses(); track line) { <li>{{ line }}</li> }
                        </ul>
                    </div>
                    <button type="button" class="cms-btn cms-btn-sm" (click)="losses.set([])">Got it</button>
                </div>
            }

            @if (pictureLines().length > 0) {
                <div class="dtmpl-editor-dialog__losses" role="status" data-test="document-pictures">
                    <i class="bi bi-image" aria-hidden="true"></i>
                    <div>
                        @for (line of pictureLines(); track line) { <div>{{ line }}</div> }
                    </div>
                    <button type="button" class="cms-btn cms-btn-sm" (click)="picturesNotPutIn.set(0); picturesNotSaved.set(0)">Got it</button>
                </div>
            }

            @if (formatsToSay()) {
                <div class="dtmpl-editor-dialog__losses" role="status" data-test="document-formats">
                    <i class="bi bi-fonts" aria-hidden="true"></i>
                    <div>{{ formatsLine }}</div>
                    <button type="button" class="cms-btn cms-btn-sm" (click)="formatsRead.set(formatsNotSaved())">Got it</button>
                </div>
            }

            <div class="dtmpl-editor-dialog__body"
                 [class.dtmpl-editor-dialog__body--split]="preview() && !narrow()">
                @if (loading()) {
                    <!-- The SAME mark the canvas shows while it paginates. Two
                         different indicators back to back read as two separate
                         waits - fetch the bytes, then a jarring swap, then lay
                         them out - when it is one wait with two phases. Same
                         glyph throughout, only the caption changes. -->
                    <div class="dtmpl-editor-dialog__loading">
                        <cms-loader label="Opening the document" />
                    </div>
                } @else if (notice() === 'unreadable') {
                    <div class="dtmpl-editor-dialog__pane dtmpl-editor-dialog__pane--unreadable"></div>
                } @else {
                    <div class="dtmpl-editor-dialog__pane">
                        <!-- A .ddoc needs no content adapter: the seam hands
                             over editor HTML already, and the projection back
                             to the model happens on the server. It DOES need
                             the units a stored document carries - underline, a
                             picture, a footnote reference, a section break -
                             or ProseMirror strips them on the way in. -->
                        <coolms-editor
                            [profile]="profileName()"
                            [pageGeometry]="sheet()"
                            [content]="editorContent()"
                            (contentChange)="onContentChange($event)"
                            (keptRemoveRequested)="onKeptRemove($event)"
                            (picturesLeftOut)="picturesNotPutIn.set($any($event))"
                            [openAt]="placeBefore()"
                            (placeChange)="onPlaceChange($any($event))"
                            [preserveDocumentFormatting]="isDdoc()"
                            [paragraphStyles]="paragraphStyles()"
                            [defaultTabStop]="defaultTabStop()"
                            [documentDefaults]="documentDefaults()"
                            [readOnly]="(host?.readOnly() ?? false) || readOnlyReason() !== null"
                            [contentAdapter]="isDdoc() ? null : textAdapter">
                            @if (!narrow() && sheet() !== null) {
                                <span cmsEditorView><ng-container *ngTemplateOutlet="sideBySide" /></span>
                            }
                        </coolms-editor>
                        <!-- Only a .ddoc has anywhere to keep a note's BODY: a
                             .dtmpl is a fragment of flow HTML with no map to
                             put one in. The insert button is gated to the same
                             surface for the same reason. -->
                        <!-- The footnotes only where there are some, or where the person opened them (Footnotes, in the menu). -->
                        @if (isDdoc() && (notesOpen() || (!narrow() && noteCount() > 0))) {
                            <app-ddoc-footnotes-panel
                                [footnotes]="ddocFootnotes()"
                                [referenced]="referencedNotes()"
                                (bodyChange)="onFootnoteBodyChange($event)"
                                (remove)="onFootnoteRemove($event)" />
                        }
                    </div>
                    @if (preview() && !narrow()) {
                        <!-- The pane shows the preview the FILE is for. A document
                             template becomes a .docx, so the site's stylesheets
                             would answer the wrong question there; everything else
                             is web content and the theme CSS is the whole point.
                             No backticks in here: this is a JS template literal. -->
                        <div class="dtmpl-editor-dialog__pane dtmpl-editor-dialog__pane--preview">
                            @if (documentPreview()) {
                                @if (pdfError()) {
                                    <div class="dtmpl-editor-dialog__preview-error">
                                        {{ pdfError() }}
                                    </div>
                                } @else if (pdfUrl()) {
                                    <cms-pdf-viewer [url]="pdfUrl()!" />
                                } @else {
                                    <div class="dtmpl-editor-dialog__preview-idle">
                                        Rendering document…
                                    </div>
                                }
                            } @else {
                                <!-- Isolated on purpose: theme CSS styles body,
                                     headings and links, and would restyle the admin
                                     around the editor if injected rather than
                                     framed. -->
                                <cms-context-frame
                                    [html]="previewHtml()"
                                    [css]="context().css"
                                    [maxWidth]="context().contentMaxWidth"
                                    title="Live preview" />
                            }
                        </div>
                    }
                }
            </div>

            <!-- Beside the zoom of a paged document; a file without pages has no zoom and shows it in the bar below. -->
            <ng-template #sideBySide>
                @if (hasExits()) {
                <button type="button" class="cms-btn cms-btn-sm" data-test="document-side-by-side"
                        [class.cms-btn-primary]="preview()" [attr.aria-pressed]="preview()"
                        [title]="previewTitle()" [attr.aria-label]="previewTitle()"
                        (click)="preview.set(!preview())">
                    <i class="bi bi-layout-split" aria-hidden="true"></i>
                </button>
                }
            </ng-template>

            <ng-template #paper>
                <!-- Paper lives in the status bar, the way a word processor
                     shows it: it describes the document rather than acting on
                     it, so it does not belong among the toolbar's verbs. Only
                     for documents and templates - a page has no paper. -->
                <!--  A .ddoc carries its paper INSIDE the file, which is the
                     whole reason the format exists, so the controls that patch
                     a Node's extras have nothing to act on here. These write
                     the FILE instead, on the next save, and every option they
                     show arrives from the server with its twips attached - the
                     browser converts no preset name into a measurement.
                     Applies to the whole document, the way Word's Page Setup
                     defaults to it. -->
                @if (isDdoc() && ddocPage()) {
                    <div class="dtmpl-editor-dialog__paper"
                         [title]="paperLabel() + '. Applies to the whole document.'">
                        <label class="dtmpl-editor-dialog__paper-label" for="ddoc-page-size">Page</label>
                        <select id="ddoc-page-size"
                                class="cms-select cms-select-sm"
                                [ngModel]="ddocSize()"
                                (ngModelChange)="onDdocSize($event)">
                            @for (o of ddocPaper()?.sizes ?? []; track o.value) {
                                <option [value]="o.value">{{ o.label }}</option>
                            }
                        </select>
                        <select class="cms-select cms-select-sm"
                                aria-label="Orientation"
                                [ngModel]="ddocOrientation()"
                                (ngModelChange)="onDdocOrientation($event)">
                            @for (o of ddocPaper()?.orientations ?? []; track o.value) {
                                <option [value]="o.value">{{ o.label }}</option>
                            }
                        </select>
                        <select class="cms-select cms-select-sm"
                                aria-label="Margins"
                                [ngModel]="ddocMargins()"
                                (ngModelChange)="onDdocMargins($event)">
                            <!-- Only while the margins ARE nobody's preset. An
                                 empty entry left permanently in the list is a
                                 choice that undoes nothing. -->
                            @if ('' === ddocMargins()) {
                                <option value="">Custom margins</option>
                            }
                            @for (o of ddocPaper()?.margins ?? []; track o.value) {
                                <option [value]="o.value">{{ o.label }} margins</option>
                            }
                        </select>
                        <!-- The sections do not all share one paper, and these
                             selects describe the first. Said out loud, because
                             the next choice makes them uniform. -->
                        @if (ddocPaperMixed()) {
                            <span class="dtmpl-editor-dialog__status"
                                  title="This document's sections are on different paper. Choosing here puts them all on one.">Mixed</span>
                        }
                    </div>
                }
                @if (!isDdoc() && documentPreview() && paperPath()) {
                    <div class="dtmpl-editor-dialog__paper">
                        <label class="dtmpl-editor-dialog__paper-label" for="dtmpl-page-size">Page</label>
                        <select id="dtmpl-page-size"
                                class="cms-select cms-select-sm"
                                [disabled]="paperSaving()"
                                [ngModel]="pageSize()"
                                (ngModelChange)="onPaperChange($event, pageOrientation())">
                            <option value="">Default</option>
                            @for (o of pageSizeOptions(); track o.value) {
                                <option [value]="o.value">{{ o.label }}</option>
                            }
                        </select>
                        <select class="cms-select cms-select-sm"
                                aria-label="Orientation"
                                [disabled]="paperSaving()"
                                [ngModel]="pageOrientation()"
                                (ngModelChange)="onPaperChange(pageSize(), $event)">
                            <option value="">As the size defines</option>
                            @for (o of orientationOptions(); track o.value) {
                                <option [value]="o.value">{{ o.label }}</option>
                            }
                        </select>
                    </div>
                }
            </ng-template>

            <div class="dtmpl-editor-dialog__footer" [class.dtmpl-editor-dialog__footer--empty]="narrow() && host !== null && !loading()">
                <span class="dtmpl-editor-dialog__status">{{ statusText() }}</span>

                @if (!narrow()) {
                    <ng-container *ngTemplateOutlet="paper" />
                    @if (sheet() === null && !loading()) {
                        <ng-container *ngTemplateOutlet="sideBySide" />
                    }
                }

                @if (host === null) {
                <div class="d-flex gap-2 align-items-center">
                    <!-- The signal BEFORE they type. The flag is the server's;
                         nothing here reads a mode bit or a membership. -->
                    @if (!access.writable()) {
                        <span class="dtmpl-editor-dialog__readonly"
                              title="The server reports this file as read-only for you. Save will ask to elevate first.">
                            <i class="bi bi-lock-fill"></i> Read-only
                        </span>
                    }
                    <button class="cms-btn cms-btn-sm" (click)="close()">Cancel</button>
                    <!-- NOT disabled on the write flag: a control that cannot be
                         pressed teaches nothing. Unwritable, Save opens the same
                         elevation prompt the interceptor raises on a 403. -->
                    <button class="cms-btn cms-btn-primary cms-btn-sm"
                            [disabled]="saving() || !dirty() || notice() === 'unreadable' || readOnlyReason() !== null"
                            (click)="save()">
                        {{ saving() ? 'Saving…' : (access.writable() ? 'Save' : 'Elevate and save') }}
                    </button>
                </div>
                }
            </div>
        </div>
    `,
    styles: [`
        /* Match PageEditor sizing verbatim (90vw/1200px, 90vh/860px) so both
         * dialogs feel like the same family. PageEditor renders fine inside
         * the cdk-dialog 'cms-editor-dialog' panel — mirroring its dimensions
         * + flex chain avoids the extra-vertical-scroll glitch we hit with
         * the smaller 85vh box. */
        .dtmpl-editor-dialog {
            position: relative;
            display: flex; flex-direction: column;
            width: min(90vw, 1200px);
            height: min(90vh, 860px);
            background: var(--cms-surface);
            border-radius: var(--cms-radius-lg);
            overflow: hidden;
        }
        /* Drawn in a host page: the page draws the bar, and the editor fills what it is given. */
        .dtmpl-editor-dialog.dtmpl-editor-dialog--hosted { width: 100%; height: 100%; max-width: none; max-height: none; border-radius: 0; }
        /* The host's bar names the file. */
        .dtmpl-editor-dialog--hosted .dtmpl-editor-dialog__title { display: none; }
        .dtmpl-editor-dialog--hosted .dtmpl-editor-dialog__actions { margin-left: auto; }
        .dtmpl-editor-dialog__options-origin { position: absolute; top: 0; right: 8px; width: 1px; height: 1px; }
        .dtmpl-editor-dialog--fullscreen {
            width: 100vw; height: 100vh;
            border-radius: 0;
        }
        .dtmpl-editor-dialog__header {
            display: flex; align-items: center; justify-content: space-between;
            padding: 10px 16px;
            border-bottom: 1px solid var(--cms-border);
            flex-shrink: 0;
        }
        .dtmpl-editor-dialog__title {
            font-size: .875rem; font-weight: 600;
            display: flex; align-items: center; gap: 8px;
            font-family: 'Courier New', monospace;
        }
        .dtmpl-editor-dialog__actions {
            display: flex; align-items: center; gap: 6px;
        }
        .dtmpl-editor-dialog__losses {
            display: flex;
            align-items: flex-start;
            gap: 8px;
            padding: 8px 16px;
            border-bottom: 1px solid var(--cms-info-subtle-border);
            background: var(--cms-info-subtle);
            color: var(--cms-text);
            flex-shrink: 0;
        }
        .dtmpl-editor-dialog__losses > div { flex: 1; }
        .dtmpl-editor-dialog__losses ul { margin: 4px 0 0; padding-left: 18px; }
        .dtmpl-editor-dialog__notice {
            display: flex; align-items: center; gap: 10px; padding: 8px 16px; flex-shrink: 0;
            background: var(--cms-warning-light); color: var(--cms-warning-text);
            border-bottom: 1px solid var(--cms-border); font-size: .8125rem;
        }
        .dtmpl-editor-dialog__notice > span:first-of-type { flex: 1; }
        .dtmpl-editor-dialog__notice-actions { display: flex; gap: 6px; flex-shrink: 0; }
        .dtmpl-editor-dialog__body {
            flex: 1; overflow: hidden;
            display: flex; flex-direction: column;
            min-height: 0;
        }
        /*
         * Split layout: TOOLBAR SPANS THE FULL WIDTH, and only the
         * writing area shares the row with the preview.
         *
         * Confining the toolbar to the left half wrapped it onto three rows
         * and ate a third of the editor's height — the buttons do not get
         * narrower, so a half-width toolbar just gets taller.
         *
         * A grid, plus display:contents on the wrappers between this body and
         * the editor's own toolbar/mount, so those two become grid items here
         * and can be placed independently. It reaches into the editor
         * component's internals, which is the cost; the alternative is a
         * toolbar this dialog cannot lay out at all.
         */
        .dtmpl-editor-dialog__body--split {
            display: grid;
            grid-template-columns: 1fr 1fr;
            grid-template-rows: auto minmax(0, 1fr);
        }
        /* Both classes on purpose: the non-split rule below is
           .dtmpl-editor-dialog__body coolms-editor {display:flex}, the same
           specificity and LATER in the sheet, so it won the tie and the editor
           host never flattened — the grid then had no items to place and the
           toolbar stayed half-width. Doubling the class outranks it. */
        /* :not(--preview) is load-bearing: both panes carry the base class, so
           without it the preview pane flattened too and its iframe became the
           unplaced grid item — the pane measured 0 wide. Only the EDITOR side
           dissolves; the preview stays a real box. */
        .dtmpl-editor-dialog__body.dtmpl-editor-dialog__body--split
            .dtmpl-editor-dialog__pane:not(.dtmpl-editor-dialog__pane--preview),
        .dtmpl-editor-dialog__body.dtmpl-editor-dialog__body--split coolms-editor { display: contents; }

        .dtmpl-editor-dialog__pane {
            flex: 1; min-width: 0; min-height: 0;
            display: flex; flex-direction: column;
        }
        .dtmpl-editor-dialog__pane--preview {
            border-left: 1px solid var(--cms-border);
            background: var(--cms-surface-muted, #f3f4f6);
            overflow: hidden;
        }
        .dtmpl-editor-dialog__body--split .dtmpl-editor-dialog__pane--preview {
            grid-column: 2; grid-row: 2;
            min-height: 0;
        }
        .dtmpl-editor-dialog__body coolms-editor {
            flex: 1; min-height: 0;
            display: flex; flex-direction: column;
        }
        /*
         * The editor's own wrapper and its two parts, reached with ng-deep
         * because they belong to the editor component.
         *
         * The wrapper carries the editor's white card — background, 1px
         * border, 6px radius. display:contents drops all three, so the card
         * moves onto the writing area, which is what the border was framing.
         * Losing it silently would leave the editor looking like bare page.
         */
        :host ::ng-deep .dtmpl-editor-dialog__body--split .cms-editor { display: contents; }
        :host ::ng-deep .dtmpl-editor-dialog__body--split .cms-editor__toolbar {
            grid-column: 1 / -1; grid-row: 1;
        }
        :host ::ng-deep .dtmpl-editor-dialog__body--split .cms-editor__mount {
            grid-column: 1; grid-row: 2;
            min-height: 0; overflow: auto;
            background: var(--cms-surface, #fff);
            border: 1px solid var(--cms-border);
            border-radius: var(--cms-radius, 6px);
        }
        .dtmpl-editor-dialog__loading {
            flex: 1; display: flex; align-items: center; justify-content: center;
            color: var(--cms-text-muted); font-size: .875rem;
        }
        /* Document-preview pane states. The error is a BANNER, not a
         * toast: it belongs to a load, and it must sit next to the stale render
         * it is explaining rather than float away after a few seconds. */
        .dtmpl-editor-dialog__preview-idle,
        .dtmpl-editor-dialog__preview-error {
            flex: 1; display: flex; align-items: center; justify-content: center;
            padding: 16px; text-align: center; font-size: .875rem;
        }
        .dtmpl-editor-dialog__preview-idle { color: var(--cms-text-muted); }
        .dtmpl-editor-dialog__preview-error { color: var(--cms-danger, #b91c1c); }
        /* The viewer is the whole pane; without this it collapses to its
         * intrinsic height inside the flex column. */
        .dtmpl-editor-dialog__pane--preview cms-pdf-viewer {
            flex: 1; min-height: 0; display: block;
        }
        /* Page setup, status-bar style. Sits between the status text
         * and the action buttons; the auto right margin keeps it left-aligned
         * next to the status rather than drifting toward Save.
         * NO BACKTICKS IN HERE: this is a JS template literal. */
        .dtmpl-editor-dialog__paper {
            display: flex; align-items: center; gap: 6px;
            margin-right: auto; margin-left: 16px;
        }
        .dtmpl-editor-dialog__paper-label {
            font-size: .8125rem; color: var(--cms-text-muted); margin: 0;
        }
        .dtmpl-editor-dialog__paper .cms-select {
            font-size: .8125rem; padding: 2px 6px; height: auto; width: auto;
        }
        .dtmpl-editor-dialog__footer {
            display: flex; align-items: center; justify-content: space-between;
            padding: 8px 16px;
            border-top: 1px solid var(--cms-border);
            flex-shrink: 0;
            font-size: .8125rem;
        }
        /* A phone: nothing at the bottom when the host's bar saves. */
        .dtmpl-editor-dialog__footer--empty { display: none; }
        .dtmpl-editor-dialog--narrow .dtmpl-editor-dialog__header { padding: 4px 8px; }
        .dtmpl-editor-dialog--narrow .dtmpl-editor-dialog__actions .cms-btn { min-width: 40px; min-height: 40px; justify-content: center; }
        .dtmpl-editor-dialog__options {
            display: flex; flex-direction: column; gap: 8px;
            box-sizing: border-box; width: 280px; max-width: calc(100vw - 16px);
            max-height: 60vh; overflow-y: auto; padding: 12px;
            color: var(--cms-text); background: var(--cms-surface);
            border: 1px solid var(--cms-border); border-radius: var(--cms-radius);
            box-shadow: var(--cms-shadow-lg);
        }
        .dtmpl-editor-dialog__options .cms-btn { min-height: 40px; }
        .dtmpl-editor-dialog__options .dtmpl-editor-dialog__paper { flex-direction: column; align-items: stretch; margin: 0; }
        .dtmpl-editor-dialog__options .dtmpl-editor-dialog__paper .cms-select { min-height: 40px; font-size: 1rem; }
        .dtmpl-editor-dialog__dirty { color: var(--cms-warning-text); font-size: .75rem; }
        .dtmpl-editor-dialog__readonly {
            display: inline-flex; align-items: center; gap: 4px;
            color: var(--cms-text-secondary); font-size: .75rem; white-space: nowrap;
        }
        .dtmpl-editor-dialog__status { color: var(--cms-text-muted); }
    `],
})
export class DtmplEditorDialogComponent {
    private readonly dialogRef  = inject(DialogRef, { optional: true });
    /** The page this editor is drawn in, in place of its dialog; null when it is its own dialog. */
    protected readonly host     = inject(EDITOR_HOST, { optional: true });
    /**
     * Where the page says this Word file is read and saved, when it has no path among the person's own files (one somebody
     * shared): then nothing here goes by the path, and nothing is offered that needs a place beside it.
     */
    private readonly address    = this.host?.address ?? null;
    private readonly data       = inject(DIALOG_DATA) as { node: VfsNodeDto };
    private readonly http       = inject(HttpClient);
    private readonly store      = inject(Store);
    private readonly toast      = inject(ToastService);
    private readonly confirm    = inject(ConfirmDialogService);
    private readonly dialogs    = inject(NativeDialogService);
    private readonly unsaved    = inject(UnsavedChangesService);
    private readonly errors     = inject(ErrorHandlerService);
    private readonly pageSizes  = inject(DocumentPageSizeService);
    private readonly previews   = inject(DocumentPreviewService);
    private readonly ddocs      = inject(DdocDocumentService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly writeAccess = inject(VfsWriteAccessService);
    private readonly authoringContext = inject(AuthoringContextService);
    /**
     * Whether the server says this node is writable, re-asked on every change
     * of elevation state. Read by the Save control below, so the
     * editor and the listing it was opened from cannot disagree.
     */
    protected readonly access = this.writeAccess.forNode(this.data.node, this.destroyRef);

    /**
     * Wires dtmpl <-> HTML for the bridge. Public so the template can bind it.
     *
     * Optional: what a `{widget:...}` token resolves to is the host's
     * catalogue, and a host without one edits the body as stored rather than
     * failing to open it. Null is what the editor's own input means by "no
     * adapter", so the binding below passes it straight through.
     */
    readonly dtmplAdapter       = inject(DTMPL_CONTENT_ADAPTER, { optional: true });
    /** What the editor is given for a template, in every host: it holds a stored text. */
    protected readonly textAdapter = this.dtmplAdapter ?? AS_STORED;

    readonly node = this.data.node;
    /** The file a copy is made from, by its id: the one opened, and after a copy the copy, where its write named it. */
    private source = this.node.id;

    /**
     * The file this editor writes to, and the version of it the open content was read at (the read's `contentHash`).
     * Every `.dtmpl` save names that version (If-Match): a file saved by someone else since is refused (412) and one
     * deleted since is not made again (404), so two people editing one file never overwrite each other unseen. After a
     * save the version is the one the save answered; after Save as a copy, the copy and its version.
     */
    readonly target = signal<{ path: string; version: string | null }>({ path: this.data.node.path, version: null });

    /**
     * Why the open content can no longer be saved over its file: it changed or went since it was read, or its version
     * was never read. The notice says so and offers Reload or Save as a copy; a save never retries on its own and
     * never merges. Or the file could not be read at all ('unreadable'): then there is no editor and no Save, only
     * Reload - an empty editor would have saved nothing over the real file.
     */
    readonly notice = signal<'changed' | 'deleted' | 'unversioned' | 'unreadable' | null>(null);

    /**
     * Whether Save as a copy can be offered. A `.dtmpl` copy is the editor's own bytes, always. A `.ddoc` copy is
     * composed by the server from the original at the version read, so there is none of a document that is gone or
     * that named no version.
     */
    readonly copyable = computed<boolean>(() => !this.isDdoc()
        || (this.hasExits() && this.notice() !== 'deleted' && this.target().version !== null));

    /** Whether what stands in the editor can be downloaded, previewed as a PDF and saved as a copy. */
    protected readonly hasExits = computed<boolean>(() => this.address === null && canLeaveTheEditor(this.node.path ?? ''));

    /** How the edits are kept where neither a save nor a copy can be made. */
    protected readonly keepEdits = computed<string>(() => this.hasExits()
        ? 'Download as .docx keeps your edits.'
        : 'Copy the text you want to keep before you reload or close.');

    /** Current editor content (HTML, post-adapter). The adapter handles the
     *  dtmpl->HTML projection on input and HTML->dtmpl on save. */
    readonly editorContent = signal<string>('');
    readonly dirty         = signal(false);
    readonly saving        = signal(false);
    readonly loading       = signal(true);
    readonly fullscreen    = signal(false);

    /** Split live preview - off by default; it costs a fetch and a frame. */
    readonly preview = signal(false);

    /** Theme stylesheets + content width for the preview frame. */
    readonly context = signal<AuthoringContextDto>({
        themeSlug: null, css: [], js: [], contentMaxWidth: null,
    });

    /**
     * DEBOUNCED editor HTML. The frame rewrites its whole document on change,
     * so feeding it every keystroke would rebuild the page mid-word; the user
     * asked for IDE-style live preview and accepted latency, which is what
     * this trades for.
     */
    readonly previewHtml = signal<string>('');

    /** Editor -> preview feed; debounced in the constructor. */
    private readonly previewFeed$ = new Subject<string>();
    readonly statusText    = computed(() =>
        this.loading() ? 'Loading…' : ''
    );

    /**
     * Editor profile.
     *
     * One dialog serves every `.dtmpl` in the VFS - it is registered against
     * the MIME type, not against a caller - so it has to work out for itself
     * whether this file is a DOCUMENT. Two signals, because documents arrive
     * two ways:
     *
     *   - a template always lives under its space's `.templates/`, which is a
     *     path the Document module owns and an admin-gated one;
     *   - an authored document can be filed in any folder the operator
     *     makes, so path proves nothing - it carries an explicit `extras`
     *     marker stamped at creation instead.
     *
     * The split exists so the page-break button and the paged canvas appear
     * only where a page is a real thing. `document-builder` extends `admin`,
     * so the other surfaces lose nothing by staying on `admin`.
     */
    readonly profileName = computed<string>(() => {
        const isTemplate = (this.node.path ?? '').includes('/.templates/');
        // `extras` is absent on plenty of nodes and the flag is absent on every
        // node predating - read it as "true only when truly present".
        const isAuthoredDocument = true === this.node.extras?.['documentNative'];

        // A `.ddoc` needs no marker and no path convention: its MIME says it is
        // a paged document, which is the point of giving it one.
        // A Word file is edited with Word's own tools (the `word` profile); a template keeps the document builder.
        if (this.address !== null || isEditedAsDocx(this.node.path ?? '')) return 'word';
        return isTemplate || isAuthoredDocument || this.isDdoc() ? 'document-builder' : 'admin';
    });

    /** Whether the file is a paged document (a template or a Word file): its paper and its document preview. */
    readonly paged = computed<boolean>(() => ['document-builder', 'word'].includes(this.profileName()));

    /**
     * Native document source, not a DTMPL fragment.
     *
     * The dialog is registered against both mimes because everything around
     * the content - the paged canvas, the split preview, the download, the
     * toolbar profile - is the same editor. Only the three things that touch
     * the FILE differ, and each branches on this.
     */
    readonly isDdoc = computed<boolean>(() => this.address !== null || DDOC_DOCUMENT_MIME === (this.node.mimeType ?? '') || isEditedAsDocx(this.node.path));

    /**
     * What could not be kept editable when a .docx was read afresh (no part of ours, or one an outside edit made
     * stale), as lines a person reads; empty when nothing was lost. Shown above the editor until dismissed.
     */
    readonly losses = signal<readonly string[]>([]);
    /** Pictures of the last paste or drop that did not come in, and those the last save left out of the file. */
    readonly picturesNotPutIn = signal(0);
    readonly picturesNotSaved = signal(0);
    readonly pictureLines = computed<readonly string[]>(() => pictureLines(this.picturesNotPutIn(), this.picturesNotSaved()));
    /**
     * The formats the last save left out, and those of them the person has read of. The text goes on naming them, so every
     * save answers them again: it is said once more only when there are others, or more places.
     */
    readonly formatsNotSaved = signal<readonly UnknownFormat[]>([]);
    readonly formatsRead = signal<readonly UnknownFormat[]>([]);
    readonly formatsToSay = computed(() => moreFormats(this.formatsNotSaved(), this.formatsRead()));
    readonly formatsLine = FORMATS_NOT_SAVED;
    /** Why the server opens this file read-only (floating objects it cannot yet keep through a save), or null. */
    readonly readOnlyReason = signal<string | null>(null);
    /** The file's own paragraph styles, for the editor's style list; none for a file that names none. */
    readonly paragraphStyles = signal<readonly OfferedParagraphStyle[]>([]);
    /** The Word file's default tab interval in twips, for the editor's tabs past the last stop; null for Word's own. */
    readonly defaultTabStop = signal<number | null>(null);
    /** The Word file's own default font and size, for the editor's boxes; null unless the file states both. */
    readonly documentDefaults = signal<{ fontFamily: string; fontSizePt: number } | null>(null);
    /** What may move in a file holding things placed on the page, in one line; the first time the file is opened here. */
    readonly placed = signal<string | null>(null);
    /** The same line for the file open, whether or not it was shown before. */
    private readonly mayMove = signal<string | null>(null);

    /** The window as wide as a phone: what stands at the bottom is in a menu. */
    readonly narrow = signal(false);
    protected readonly optionsOpen = signal(false);
    /** This window draws its own header: it is a dialog, or its host page draws no commands. */
    protected readonly ownHeader = this.host?.offer === undefined;
    /** The notes shown on a phone, asked for in the menu. */
    readonly notesOpen = signal(false);
    protected readonly noteCount = computed(() => Object.keys(this.ddocFootnotes()).length);
    protected readonly hasPaper = computed(() => this.documentPreview() && this.paperPath() !== '');
    protected readonly optionsPositions: ConnectedPosition[] = [
        { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
        { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
    ];
    private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
    protected readonly releaseOptions = inject(FloatingMenus).track(() => this.optionsOpen(), () => this.optionsOpen.set(false));

    protected readonly downloads = computed(() => this.commands().filter(c => c.place === 'download'));
    /** What can be done with the file beside editing it: a host page draws these in its bar, this window in its own. */
    protected readonly commands = computed((): readonly HostedCommand[] => {
        const waiting = this.downloading() ? 'The file is being prepared.' : null;
        const count = this.noteCount();
        return [
            ...(this.documentPreview() && this.hasExits() ? [
                { id: 'download-docx', label: 'Download as Word', place: 'download' as const, disabledReason: waiting, run: () => this.downloadAs('docx') },
                { id: 'download-pdf', label: 'Download as PDF', place: 'download' as const, disabledReason: waiting, run: () => this.downloadAs('pdf') },
            ] : []),
            ...(this.isDdoc() ? [{
                id: 'footnotes', label: this.notesOpen() ? 'Hide footnotes' : count > 0 ? `Footnotes (${count})` : 'Footnotes',
                place: 'more' as const, run: () => this.notesOpen.update(open => !open),
            }] : []),
            ...(this.isDdoc() || this.hasPaper() ? [{ id: 'page-setup', label: 'Page setup', place: 'more' as const, run: () => this.optionsOpen.set(true) }] : []),
        ];
    });

    protected runCommand(id: string): void {
        this.commands().find(c => c.id === id)?.run();
    }

    protected onOptionsKey(event: KeyboardEvent): void {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        this.optionsOpen.set(false);
    }

    /** Follows the window's own width: a dialog, a page, and a phone turned on its side. */
    private followWidth(): void {
        if (typeof ResizeObserver !== 'function') return;
        const observer = new ResizeObserver(entries => {
            const width = entries.at(-1)?.contentRect.width ?? 0;
            if (width > 0) this.narrow.set(width < NARROW_PX);
        });
        this.destroyRef.onDestroy(() => observer.disconnect());
        afterNextRender(() => {
            const drawn = this.element.nativeElement.querySelector('.dtmpl-editor-dialog');
            if (drawn !== null) observer.observe(drawn);
        });
    }

    /**
     * The stored document, kept so a save can send back one section per
     * section the file has. Null until the first load lands.
     */
    private readonly ddocPayload = signal<DdocPayload | null>(null);

    /** Which section of the file each section in the editor is: a break deleted, moved or copied changes that. */
    private sections = SectionPlaces.NONE;

    /**
     * The paper the whole document is on, as the author has it NOW.
     *
     * Seeded from the first section and replaced by the controls below. Null
     * until the first load lands, and for everything that is not a `.ddoc`.
     */
    readonly ddocPage = signal<DdocPage | null>(null);

    /**
     * What the author may choose from, twips included.
     *
     *  The only source of a measurement in this component. Every handler
     * below looks a row up and copies its numbers; none of them works out what
     * A4 is, or what rotating it does - that table lives once, on the server
     * (`PageSizeResolver`), and a second copy here is the drift the `.ddoc`
     * paper seam was shaped to avoid.
     */
    readonly ddocPaper = signal<DdocPaperCatalog | null>(null);

    /**
     * The three selects, held as SELECTIONS rather than derived back out of
     * the twips.
     *
     * Deriving them would mean matching numbers against the catalog on every
     * change - the same lookup the server already did once, and the first place
     * a rounding difference would show up as a select that jumps to Custom
     * after the author picked A4.
     */
    readonly ddocSize = signal<string>('');
    readonly ddocOrientation = signal<string>('');
    readonly ddocMargins = signal<string>('');

    /**
     * Whether a save should carry the paper at all.
     *
     *  Absent means "unchanged" to the server's merge, so a save that only
     * touched the text must leave `page` out - that is what lets somebody
     * else's paper edit survive it.
     */
    private readonly ddocPaperDirty = signal(false);

    /**
     * The stored sections are not all on one paper.
     *
     * Cleared the moment the author chooses, because from then on the controls
     * describe one paper and a save writes it to every section.
     */
    readonly ddocPaperMixed = signal(false);

    /**
     * The document's notes, by id, as the author has them now.
     *
     * Seeded from the file and edited in the panel. Kept here rather than in
     * the panel because a save has to send them and the panel is not the thing
     * that talks to the server.
     */
    readonly ddocFootnotes = signal<Record<string, string>>({});

    /**
     * What a save should say about the notes - only what the author touched.
     *
     *  Absent means unchanged to the merge, so sending every note back would
     * overwrite somebody else's edit to a note this author never opened.
     * `null` against an id DELETES it, the same gesture a header variant uses,
     * because `''` is a real empty note and the two must not be one thing.
     */
    private readonly ddocEditedNotes = signal<Record<string, string | null>>({});

    /** The note ids the body points at, in document order. */
    readonly referencedNotes = computed<readonly number[]>(
        () => (this.isDdoc() ? referencedFootnoteIds(this.editorContent()) : []),
    );

    /** The document's paper, said in millimetres, for the status bar. */
    readonly paperLabel = computed<string>(() => {
        const page = this.ddocPage();
        if (!page) return '';

        const mm = (twips: number): number => Math.round(twips / 1440 * 25.4);

        return `${mm(page.widthTwips)} × ${mm(page.heightTwips)} mm · ${page.orientation}`;
    });

    /**
     * The template's paper, or null for "no sheets". Null is the right
     * default for everything that is not a document template - an HTML page has
     * no pages - and also for a template that opted into no page size, since
     * the renderer then uses PHPWord's own default and drawing A4 would be a
     * claim we cannot honour.
     */
    readonly sheet = signal<PageGeometry | null>(null);

    /**
     * The paper controls. defaulted a new document to A4 and left
     * no way to change it: templates have the Edit Template dialog, documents
     * had nothing at all. These drive the same `extras.pageSize` /
     * `pageOrientation` the renderer reads, so changing them here changes the
     * .docx as well as the canvas.
     */
    readonly pageSizeOptions = signal<readonly DocumentPageSizeOption[]>([]);
    readonly orientationOptions = signal<readonly DocumentPageSizeOption[]>([]);
    readonly pageSize = signal<string>('');
    readonly pageOrientation = signal<string>('');
    /** VFS path of the node to patch; empty until the paper fetch lands. */
    readonly paperPath = signal<string>('');
    readonly paperSaving = signal(false);

    /**
     * Which preview this file deserves.
     *
     * A document template becomes a .docx, so showing it inside the site's
     * stylesheets would answer a question nobody asked - the theme styles a web
     * page, and this content will never be one. Everything else IS web content,
     * where the theme CSS is the entire point. One toggle, and the pane shows
     * whichever preview means something; no mode picker for a choice that only
     * ever has one right answer.
     */
    readonly documentPreview = computed<boolean>(() => this.paged());

    /** Says which preview the toggle opens, so the button is not a mystery. */
    readonly previewTitle = computed<string>(() => this.documentPreview()
        ? 'Toggle live preview — renders the document the way the .docx will look'
        : 'Toggle live preview — renders in the site\'s own theme styles');

    /** Blob URL of the rendered PDF; null while none has been produced yet. */
    readonly pdfUrl = signal<string | null>(null);
    readonly pdfError = signal<string | null>(null);
    /** Guards the download buttons against a second click mid-render. */
    readonly downloading = signal(false);

    /** Editor -> DOCX render feed. Debounced and switch-mapped below. */
    private readonly docFeed$ = new Subject<string>();

    // Where the person was in a Word file: kept by the application for them and the file, never in the file.
    private readonly places = this.address !== null || isEditedAsDocx(this.data.node.path) ? inject(EDITOR_PLACES, { optional: true }) : null;
    /** Where they left it; null until it is known, and where nothing is. */
    protected readonly placeBefore = signal<PlaceInText | null>(null);

    /** Asked for beside the content: at the opening once it shows how wide the window is, and by Reload, where the person has gone on. */
    private askForPlace(): void {
        this.placeBefore.set(null);
        if (this.hasPlace()) void this.places?.before<PlaceInText>(this.node.id, this.placeWidth()).then(place => this.placeBefore.set(place));
    }

    /** Not once a copy is edited in place of the file opened: only that file's id is known here. */
    private hasPlace(): boolean {
        return this.target().path === this.node.path;
    }

    protected onPlaceChange(place: PlaceInText): void {
        if (this.hasPlace()) this.places?.now(this.node.id, this.placeWidth(), place);
    }

    private placeWidth(): EditorPlaceWidth {
        const width = this.element.nativeElement.querySelector('.dtmpl-editor-dialog')?.clientWidth ?? 0;

        return width < NARROW_PX ? 'narrow' : 'wide';
    }

    constructor() {
        this.followWidth();
        afterNextRender(() => this.askForPlace());
        this.host?.offer?.(this.commands);
        // Said when the file is edited, not while it is only read, and the first time alone.
        effect(() => {
            const line = this.mayMove();
            if (line === null || (this.host?.readOnly() ?? false)) return;
            untracked(() => {
                this.mayMove.set(null);
                if (firstTimePlaced(this.node.id)) this.placed.set(line);
            });
        });
        // beforeunload half of the guard: the per-dialog confirm
        // cannot see a tab close or a reload. Disposed with the component, so
        // a closed editor stops voting.
        this.destroyRef.onDestroy(this.unsaved.watch(this, () => this.dirty()));
        this.tellHost();
        this.loadContent();
        this.loadSheet();
        this.wireDocumentPreview();

        // Fetch the theme context once, the first time the preview is opened -
        // an editor nobody previews should not pay for it. The service
        // caches, so reopening is free. Document templates never take this
        // path: their preview is the PDF, and the theme has nothing to say
        // about it.
        effect(() => {
            if (!this.preview() || this.documentPreview() || null !== this.context().themeSlug) {
                return;
            }
            untracked(() => {
                this.previewHtml.set(this.editorContent());
                this.authoringContext.get().pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe(ctx => this.context.set(ctx));
            });
        });

        // Opening the pane must render what is already on screen; the feed only
        // carries EDITS, so without this the first thing an author sees after
        // clicking preview is "Rendering document..." until they type.
        effect(() => {
            if (this.preview() && this.documentPreview()) {
                untracked(() => this.docFeed$.next(this.editorContent()));
            }
        });

        // Debounce the editor -> frame feed.
        this.previewFeed$
            .pipe(debounceTime(400), takeUntilDestroyed(this.destroyRef))
            .subscribe(html => this.previewHtml.set(html));
    }

    /**
     * Editor content -> rendered PDF, for document templates only.
     *
     * **Debounced far harder than the web preview (400ms).** That one rewrites
     * an iframe locally; this one composes a .docx and puts it through
     * LibreOffice, so a keystroke-rate feed would queue conversions faster than
     * the server retires them and the pane would always be showing an older
     * document than the one on screen. `switchMap` is the other half of that:
     * a render whose input is already stale is cancelled rather than raced to
     * the finish.
     *
     * Blob URLs are revoked as they are replaced - one per render, and a
     * document being edited produces a great many.
     */
    private wireDocumentPreview(): void {
        this.docFeed$
            .pipe(
                debounceTime(1200),
                switchMap(html => (this.isDdoc()
                    ? this.ddocs.render(this.target().path, this.ddocSectionsToSend(html), this.ddocFootnotesToSend())
                    : this.previews.render(this.node.id, html)
                ).pipe(
                    map(blob => ({ blob, error: null as string | null })),
                    // Caught INSIDE the switchMap: an error reaching the outer
                    // stream completes it, and the preview would then be dead
                    // for the rest of the session with no sign of why.
                    catchError((err: unknown) => of({ blob: null, error: this.errors.humanize(err) })),
                )),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(({ blob, error }) => {
                if (blob) {
                    this.swapPdfUrl(URL.createObjectURL(blob));
                    this.pdfError.set(null);
                    return;
                }
                // Keep the last good render on screen behind the message: a
                // transient failure should not blank the pane an author is
                // working against.
                this.pdfError.set(error);
            });

        this.destroyRef.onDestroy(() => this.swapPdfUrl(null));
    }

    /**
     * Render and save the document as a file.
     *
     * Sends the CURRENT editor content, so what downloads is what is on screen
     * - unsaved edits included. That is the useful behaviour for an authored
     * document: the alternative, rendering the last SAVED bytes, would hand
     * back a file that silently disagrees with the editor.
     */
    downloadAs(format: 'docx' | 'pdf'): void {
        if (this.downloading()) return;
        this.downloading.set(true);

        const bytes$ = this.isDdoc()
            ? this.ddocs.download(this.target().path, this.ddocSectionsToSend(this.editorContent()), format, this.ddocFootnotesToSend())
            : this.previews.download(this.node.id, this.editorContent(), format);

        bytes$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (blob) => {
                    this.downloading.set(false);
                    this.saveBlob(blob, format);
                },
                error: (err: unknown) => {
                    this.downloading.set(false);
                    this.toast.error(this.errors.humanize(err), 'Download failed');
                },
            });
    }

    /** Hand a blob to the browser as a download, then release the object URL. */
    private saveBlob(blob: Blob, format: string): void {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        // The server sets Content-Disposition with the Node's own name, but a
        // blob download cannot see it - the name has to be rebuilt here. Same
        // rule as the server's: replace the extension, never append to it.
        link.download = (this.node.name ?? 'document').replace(/\.(dtmpl|ddoc)$/i, '') + '.' + format;
        link.click();
        // Revoked on the next tick: revoking synchronously can beat the
        // browser's own read of the URL and produce an empty file.
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }

    /** Replace the current object URL, revoking the one it displaces. */
    private swapPdfUrl(next: string | null): void {
        const previous = this.pdfUrl();
        this.pdfUrl.set(next);
        if (previous) {
            URL.revokeObjectURL(previous);
        }
    }

    /**
     * Ask the document module for this template's paper.
     *
     * Only for templates: the endpoint resolves a DOCUMENT template Node, and
     * asking it about a theme fragment would be a 404 per open. Failure is
     * silent and leaves the canvas unpaged - an author who cannot write because
     * the paper lookup failed is worse off than one writing on a plain canvas.
     */
    private loadSheet(): void {
        // A `.ddoc` states its own paper and `loadDdoc()` has already applied
        // it. Asking the Node-extras endpoint would answer with the folder's
        // idea of the paper, which is the arrangement replaced.
        if (this.isDdoc() || !this.paged()) {
            return;
        }

        this.pageSizes.fetch(this.node.id).pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                // `sheet` is ABSENT rather than null when unset - the API
                // omits null properties, so `?? null` and never `null ===`.
                next: dto => this.applyPaper(dto),
                error: () => this.sheet.set(null),
            });
    }

    /** Seed (or re-seed) the canvas and the paper controls from one payload. */
    private applyPaper(dto: DocumentPageSizeDto): void {
        this.sheet.set(dto.sheet ?? null);
        this.pageSizeOptions.set(dto.options ?? []);
        this.orientationOptions.set(dto.orientationOptions ?? []);
        this.pageSize.set(dto.pageSize ?? '');
        this.pageOrientation.set(dto.pageOrientation ?? '');
        this.paperPath.set(dto.path ?? '');
    }

    /**
     * Persist the paper and re-read the geometry.
     *
     * Both keys go in ONE patch even though only one select moved: they are two
     * halves of the same paper, and a patch carrying one clears the other -
     * the trap [[feedback_node_extras_lost_update]] records.
     *
     * The new sheet is RE-FETCHED rather than computed here. The mm-per-preset
     * table lives in `PageSizeResolver`, derived from the very array the
     * renderer hands PHPWord; deriving it a second time in TypeScript is how
     * the canvas and the .docx start disagreeing.
     */
    onPaperChange(size: string, orientation: string): void {
        const path = this.paperPath();
        if ('' === path || this.paperSaving()) {
            return;
        }

        this.paperSaving.set(true);
        // Optimistic on the CONTROLS only, so the selects do not snap back
        // while the round-trip is in flight; the canvas waits for the server's
        // geometry.
        this.pageSize.set(size);
        this.pageOrientation.set(orientation);

        this.pageSizes.save(path, size || null, orientation || null)
            .pipe(
                switchMap(() => this.pageSizes.fetch(this.node.id)),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe({
                next: (dto) => {
                    this.paperSaving.set(false);
                    this.applyPaper(dto);
                },
                error: (err: unknown) => {
                    this.paperSaving.set(false);
                    this.toast.error(this.errors.humanize(err), 'Could not change the page setup');
                },
            });
    }

    /**
     * The document's sections, joined for editing.
     *
     * A `.ddoc` is a LIST of sections and the editor holds one flow, so they
     * are joined with a section-break atom and split apart again on save.
     * Showing only the first would leave the rest invisible while still saving
     * it - an author would see a document shorter than the one they have.
     */
    private loadDdoc(): void {
        // The document and the version it is at, from one read: the version every save of it names.
        this.ddocs.read(this.address ?? this.target().path).pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (payload) => {
                    this.target.update(t => ({ ...t, version: payload.contentHash ?? null }));
                    this.notice.set(payload.contentHash ? null : 'unversioned');
                    this.ddocPayload.set(payload);
                    this.losses.set(lossLines(payload));
                    this.picturesNotPutIn.set(0);
                    this.picturesNotSaved.set(0);
                    this.formatsNotSaved.set([]);
                    this.formatsRead.set([]);
                    const read = payload as Partial<DocxRead>;
                    this.readOnlyReason.set(read.readOnlyReason ?? null);
                    this.paragraphStyles.set(paragraphStylesOf(read));
                    this.defaultTabStop.set(defaultTabStopOf(read));
                    this.documentDefaults.set(documentDefaultsOf(read));
                    const line = read.readOnlyReason ? null : placedLine(read.placed ?? []);
                    this.mayMove.set(line);
                    this.sections = SectionPlaces.of(payload.sections.length, payload.contentHash ?? null);
                    this.editorContent.set(this.sections.join(payload.sections));
                    this.seedDdocPaper(payload);
                    this.ddocFootnotes.set({ ...payload.footnotes });
                    this.ddocEditedNotes.set({});
                    this.loading.set(false);
                },
                // Never an empty document a Save could write over the real one (its first section, by position):
                // unread, there is nothing to edit.
                error: (err: unknown) => {
                    this.notice.set('unreadable');
                    this.loading.set(false);
                    this.toast.error(this.errors.humanize(err), 'Could not open the document');
                },
            });
    }

    /** Seed the paper controls and the canvas from a freshly read document. */
    private seedDdocPaper(payload: DdocPayload): void {
        //  Guarded even though the compiler says it need not be: indexing an
        // array yields the element type here, so TypeScript believes a section
        // is always there. The server refuses a document with no sections, so
        // this is belt and braces - but the belt is what turns a malformed
        // payload into empty controls rather than a crash inside them.
        const page: DdocPage | undefined = payload.sections[0]?.page;

        this.ddocPaper.set(payload.paper);
        this.ddocPage.set(page ?? null);
        // A preset the server could not name comes back null, and the catalog
        // then carries a row for this document's own paper. Selecting it keeps
        // the size select honest AND makes the orientation select work, since
        // that row carries both ways up.
        this.ddocSize.set(undefined === page ? '' : (page.preset ?? DDOC_CUSTOM_SIZE));
        this.ddocOrientation.set(page?.orientation ?? '');
        this.ddocMargins.set(page?.marginPreset ?? '');
        this.ddocPaperDirty.set(false);
        this.ddocPaperMixed.set(sectionsDisagreeOnPaper(payload));
        this.sheet.set(this.geometryOf(page));
    }

    /**
     * The canvas's sheet, from the paper the document states.
     *
     *  Twips to millimetres is arithmetic on the document's own numbers -
     * 1440 to the inch - not a second copy of `PageSizeResolver`'s table of
     * presets. Re-deriving THAT here is what would make the canvas and the
     * .docx disagree.
     *
     * The margins go with it: the canvas used to write on a fixed
     * 20mm frame whatever the file said, so a document with one-inch margins
     * paginated on screen against a writing width the .docx does not give it.
     */
    private geometryOf(page: DdocPage | null): PageGeometry | null {
        if (!page) return null;

        const mm = (twips: number): string => `${(twips / 1440 * 25.4).toFixed(2)}mm`;

        return {
            width: mm(page.widthTwips),
            height: mm(page.heightTwips),
            margins: {
                top: mm(page.margins.top),
                right: mm(page.margins.right),
                bottom: mm(page.margins.bottom),
                left: mm(page.margins.left),
            },
        };
    }

    /**
     * A different paper size, at whichever way up is currently chosen.
     *
     * Both come off the SAME catalog row, so the dimensions and the marker can
     * never disagree - which is the failure a landscape-labelled portrait page
     * is.
     */
    onDdocSize(value: string): void {
        const row = this.ddocPaper()?.sizes.find(size => value === size.value);
        const pair = undefined === row ? null : this.pairFor(row, this.ddocOrientation());
        if (null === pair) return;

        this.ddocSize.set(value);
        this.applyDdocPage({
            widthTwips: pair.widthTwips,
            heightTwips: pair.heightTwips,
        });
    }

    /** The same paper the other way up - the row already carries both. */
    onDdocOrientation(value: string): void {
        const row = this.ddocPaper()?.sizes.find(size => this.ddocSize() === size.value);
        const pair = undefined === row ? null : this.pairFor(row, value);
        if (null === pair) return;

        this.ddocOrientation.set(value);
        this.applyDdocPage({
            widthTwips: pair.widthTwips,
            heightTwips: pair.heightTwips,
            orientation: value,
        });
    }

    onDdocMargins(value: string): void {
        const preset = this.ddocPaper()?.margins.find(margin => value === margin.value);
        if (undefined === preset) return;

        this.ddocMargins.set(value);
        this.applyDdocPage({
            margins: {
                top: preset.top, right: preset.right, bottom: preset.bottom, left: preset.left,
            },
        });
    }

    /**
     * A size row's dimensions for one orientation.
     *
     * Keyed by the same two strings the orientation options carry, so this is a
     * LOOKUP into what the server sent rather than a rule about which number
     * goes where.
     */
    private pairFor(row: DdocPaperSize, orientation: string): DdocPaperSize['portrait'] | null {
        if ('portrait' === orientation) return row.portrait;
        if ('landscape' === orientation) return row.landscape;

        return null;
    }

    /**
     * Fold a paper change into the pending page and show it immediately.
     *
     * Marks the document dirty rather than saving: the paper lives in the FILE,
     * and the seam requires every section's body alongside it - so a
     * paper-only save would quietly write the author's unsaved text too. It
     * goes with the next Save, which is what a word processor does anyway.
     */
    private applyDdocPage(patch: Partial<DdocPage>): void {
        const page = this.ddocPage();
        if (null === page) return;

        const next: DdocPage = { ...page, ...patch };
        this.ddocPage.set(next);
        this.ddocPaperDirty.set(true);
        this.ddocPaperMixed.set(false);
        this.dirty.set(true);
        this.sheet.set(this.geometryOf(next));
    }

    /**
     * The sections to send, carrying the paper only when the author moved it.
     *
     * Used by the save, the live preview and the download alike, so what an
     * author previews is the paper they just chose rather than the one on disk.
     */
    private ddocSectionsToSend(html: string): DdocSectionSent[] {
        const page = this.ddocPage();

        return this.sections.sent(html, this.ddocPaperDirty() && null !== page ? page : undefined);
    }

    /**
     * The notes to send - the ones the author edited or deleted, and no others.
     *
     * Undefined when there are none, so the payload does not mention the notes
     * at all. Same contract as the paper, for the same reason.
     */
    private ddocFootnotesToSend(): DdocFootnoteEdits | undefined {
        const edited = this.ddocEditedNotes();

        return 0 === Object.keys(edited).length ? undefined : (edited as DdocFootnoteEdits);
    }

    /** One note's body changed in the panel. */
    onFootnoteBodyChange(change: { id: number; html: string }): void {
        const key = String(change.id);
        if (this.ddocFootnotes()[key] === change.html) {
            // The editor emits on mount as well as on edit; a no-op change must
            // not put the note in the save payload, or opening the panel would
            // be enough to overwrite somebody else's edit to it.
            return;
        }

        this.ddocFootnotes.set({ ...this.ddocFootnotes(), [key]: change.html });
        this.ddocEditedNotes.set({ ...this.ddocEditedNotes(), [key]: change.html });
        this.dirty.set(true);
    }

    /**
     * Delete a note.
     *
     *  The MARKERS stay. Removing them would mean rewriting the body the
     * author is editing from under their caret, and a marker whose note has
     * gone is not broken - the server hands it an empty note back, which is
     * something an author can see and fill in.
     */
    onFootnoteRemove(id: number): void {
        const key = String(id);
        const remaining = { ...this.ddocFootnotes() };
        delete remaining[key];

        this.ddocFootnotes.set(remaining);
        this.ddocEditedNotes.set({ ...this.ddocEditedNotes(), [key]: null });
        this.dirty.set(true);
    }

    private loadContent(): void {
        if (this.isDdoc()) {
            this.loadDdoc();

            return;
        }

        const url = this.fileContentUrl();
        if (!url) {
            this.loading.set(false);
            return;
        }

        // The content and the version it is at, from one read: the version every save of this content names.
        this.http.get<{ content: string; contentHash?: string | null; fileId?: string | null }>(url).pipe(
            takeUntilDestroyed(this.destroyRef),
        ).subscribe({
            next: ({ content, contentHash, fileId }) => {
                // Read by its path: another file may stand there by now, and a copy is made from what was read.
                this.source = fileId || this.source;
                this.target.update(t => ({ ...t, version: contentHash ?? null }));
                this.notice.set(contentHash ? null : 'unversioned');
                this.editorContent.set(content ?? '');
                this.loading.set(false);
            },
            // Never an empty file a Save could write over the real one: unread, there is nothing to edit.
            error: () => {
                this.notice.set('unreadable');
                this.loading.set(false);
            },
        });
    }

    /** The editor in this dialog: the one a kept fragment is removed from. */
    private readonly editor = viewChild(CoolmsEditorComponent);

    /**
     * A kept fragment's Remove: asked first, as anything that drops what the document holds. On yes the editor removes
     * it, and the save leaves its id out, which the server takes as removed on purpose.
     */
    onKeptRemove(request: KeptRemoveRequest): void {
        this.confirm.open({
            title: `Remove "${request.label}"?`,
            message: 'It is kept as it came because this editor cannot change it. Removed, it is not in the saved document.',
            confirmLabel: 'Remove',
            danger: true,
        }).subscribe(yes => {
            if (yes) this.editor()?.removeKeptFragment(request.id);
        });
    }

    onContentChange(html: string): void {
        // Bridge emits the post-adapter editor HTML; the adapter's
        // `toStorage()` will run on save to turn it back into dtmpl.
        this.editorContent.set(html);
        // Same HTML feeds whichever preview this file gets - the theme frame
        // or the rendered PDF. Only the open one is fed: a
        // closed pane should not be costing a server-side conversion per pause.
        if (this.preview()) {
            if (this.documentPreview()) {
                this.docFeed$.next(html);
            } else {
                this.previewFeed$.next(html);
            }
        }
        this.dirty.set(true);
    }

    save(): void {
        if (this.saving() || this.notice() === 'unreadable' || this.readOnlyReason() !== null) return;

        // The server says this file is not writable for this session. Offer
        // elevation rather than sending a request that is already known to be
        // refused; on a grant `access.writable()` flips on its own, because
        // the grant re-states the node.
        if (!this.access.writable()) {
            this.access.request().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
                next: granted => {
                    if (granted) this.save();
                },
                error: () => undefined,
            });

            return;
        }

        if (this.isDdoc()) {
            this.saveDdoc();

            return;
        }

        const url = this.fileContentUrl();
        if (!url) return;

        // Over a file that changed or went, or whose version was never read: the edits go to a copy, never over it.
        const version = this.target().version;
        if (this.notice() !== null || version === null) {
            this.notice.set(this.notice() ?? 'unversioned');
            void this.saveAsCopy();

            return;
        }

        this.saving.set(true);
        const sent = this.asSent();
        const stored = this.dtmplAdapter?.toStorage(sent.html) ?? sent.html;
        const headers = new HttpHeaders({ 'If-Match': `"${version}"` });

        // The answer names the files the saved body shows that a visitor with no account may not read
        // (filled only when the file is a page visitors see).
        this.http.put<{ contentHash?: string | null; hiddenFromVisitors?: readonly HiddenFromVisitorsFile[] }>(url, { content: stored }, { headers }).pipe(
            takeUntilDestroyed(this.destroyRef),
        ).subscribe({
            next: res => this.savedTemplate(res, sent),
            // A bare 'Save failed' hides the one thing the author needs. The
            // seeded templates under `.templates/` are mode 0444, so the real
            // answer is "Permission denied: cannot write <path>" - and without
            // it the dialog just keeps saying "unsaved changes" forever with
            // no reason given.
            error: (err: unknown) => {
                this.saving.set(false);
                const status = err instanceof HttpErrorResponse ? err.status : 0;
                if (status === 412 || status === 404) {
                    this.notice.set(status === 412 ? 'changed' : 'deleted');

                    return;
                }
                this.toast.error(this.errors.humanize(err), 'Save failed');
            },
        });
    }

    /** A template saved: the version it is at now, the edits stored, and the files visitors may not read named. */
    private savedTemplate(res: { contentHash?: string | null; hiddenFromVisitors?: readonly HiddenFromVisitorsFile[] } | null, sent: SentEdits): string | null {
        const next = res?.contentHash ?? null;
        this.target.update(t => ({ ...t, version: next }));
        if (next === null) {
            this.notice.set('unversioned');
        }
        this.storedUpTo(sent);
        this.saving.set(false);
        const warning = hiddenFromVisitorsMessage(hiddenFromVisitorsOf(res));
        if (warning === null) {
            this.toast.success('Saved', this.fileName());
        } else {
            this.toast.warning(`Saved. ${warning}`, this.fileName());
        }
        return next;
    }

    /** The edits as they are now: what a save takes, to be told from what changes after it. */
    private asSent(): SentEdits {
        return { html: this.editorContent(), page: this.ddocPage(), notes: this.ddocEditedNotes() };
    }

    /**
     * Everything `sent` is stored; what changed since stays unsaved. In a page nothing can be typed while a save is on its
     * way, since the page takes the file as saved whatever is said here, but a picture may still arrive in the text. The
     * paper and the notes that are stored are not said again by the next save, which is what lets somebody else's change
     * of them survive it.
     */
    private storedUpTo(sent: SentEdits): void {
        const paper = this.ddocPage() !== sent.page;
        const notes = Object.entries(this.ddocEditedNotes()).filter(([id, html]) => sent.notes[id] !== html);
        this.ddocPaperDirty.set(paper);
        this.ddocEditedNotes.set(Object.fromEntries(notes));
        this.dirty.set(paper || notes.length > 0 || this.editorContent() !== sent.html);
    }

    /** The formats a save or a copy left out. An answer that does not say leaves the line as it stands. */
    private formatsLeftOut(res: DocumentSaved | null): void {
        const now = res?.unknownFormats;
        if (now === undefined) return;
        this.formatsRead.update((read) => stillRead(now, read));
        this.formatsNotSaved.set(now);
    }

    /** A document saved: the version it is at now, where its sections stand, and its paper and notes stored. */
    private savedDocument(res: DocumentSaved | null, sent: SentEdits): string | null {
        const next = res?.contentHash ?? null;
        this.sections = this.sections.saved(sent.html);
        this.picturesNotSaved.set(res?.droppedPictures ?? 0);
        this.formatsLeftOut(res);
        this.target.update(t => ({ ...t, version: next }));
        if (next === null) {
            this.notice.set('unversioned');
        }
        this.storedUpTo(sent);
        this.saving.set(false);
        this.toast.success('Saved', this.fileName());
        return next;
    }

    /**
     * Hosted: once the file is read the host is told it can save, or why it cannot (unread, or its version unread);
     * and each time the edits go from saved to changed, the host is told; again when it goes back to editing with
     * something unsaved, since it takes the file as saved after every save and hears no change while it is read only.
     */
    private tellHost(): void {
        const host = this.host;
        if (host === null) return;
        let told = false;
        effect(() => {
            const loading = this.loading();
            const notice = this.notice();
            if (loading || told) return;
            told = true;
            untracked(() => {
                const why = this.readOnlyReason();
                if (why !== null) {
                    // Opened read-only by the server: the host is told why and offers no save.
                    host.refused(why);
                } else if (notice === 'unreadable') {
                    host.refused('This file could not be read, so it cannot be edited here.');
                } else if (notice === 'unversioned') {
                    host.refused('The version of this file could not be read, so it is never saved over.');
                } else {
                    const address = this.address;
                    host.register({
                        save: version => this.saveOver(version),
                        text: () => this.editorContent(),
                        ...(address === null ? {} : {
                            withChanges: (version: string) => this.ddocs.withChanges(
                                address, version, this.ddocSectionsToSend(this.asSent().html), this.ddocFootnotesToSend(),
                            ),
                        }),
                        ...(address === null && isEditedAsDocx(this.target().path) ? {
                            copy: (name: string, folder?: string) => this.copyInPage(name, folder), copyNeedsOriginal: true,
                        } : {}),
                    });
                }
            });
        });
        effect(() => {
            if (this.dirty() && !host.readOnly()) untracked(() => host.changed());
        });
    }

    /**
     * Hosted: the edits saved over `version` (If-Match), as the template or the document they are, answering the
     * version written. Not writable here, the elevation is asked first. Saved meanwhile (412) or deleted meanwhile
     * (404) is refused and nothing is overwritten or made again; any other refusal carries the server's sentence.
     */
    async saveOver(version: string): Promise<string> {
        // Of a file somebody shared the server alone says who may write it: no elevation reaches it.
        if (this.address === null && !this.access.writable()) {
            const granted = await firstValueFrom(this.access.request(), { defaultValue: false });
            if (!granted) throw new HostedSaveRefused(403, null);
        }
        this.saving.set(true);
        const sent = this.asSent();
        try {
            let next: string | null;
            if (this.isDdoc()) {
                const res = await firstValueFrom(this.ddocs.write(
                    this.address ?? this.target().path, version, this.ddocSectionsToSend(sent.html), this.ddocFootnotesToSend(),
                ));
                next = this.savedDocument(res, sent);
            } else {
                const url = this.fileContentUrl();
                if (!url) throw new HostedSaveRefused(0, null);
                const stored = this.dtmplAdapter?.toStorage(sent.html) ?? sent.html;
                const res = await firstValueFrom(this.http.put<{ contentHash?: string | null; hiddenFromVisitors?: readonly HiddenFromVisitorsFile[] }>(
                    url, { content: stored }, { headers: new HttpHeaders({ 'If-Match': `"${version}"` }) },
                ));
                next = this.savedTemplate(res, sent);
            }
            return next ?? version;
        } catch (err: unknown) {
            this.saving.set(false);
            if (err instanceof HostedSaveRefused) throw err;
            const status = err instanceof HttpErrorResponse ? err.status : 0;
            throw new HostedSaveRefused(status, status === 412 || status === 404 ? null : this.errors.humanize(err));
        }
    }

    /**
     * Hosted: what stands in a Word file's editor as a new file called `name`, beside it or in `folder`, never over a file. The
     * server composes it from the file as it was at the version opened, so nothing saved since by somebody else is in it.
     * This editor stays at its file with the edits unsaved: the page opens the copy. A name without the ending of the file
     * takes it. Refused with 404 only where the file itself is gone; a missing folder is a sentence with 0.
     */
    private async copyInPage(name: string, folder?: string): Promise<HostedCopy> {
        const { path, version } = this.target();
        if (version === null) throw new HostedSaveRefused(0, null);
        const named = isEditedAsDocx(name) ? name : `${name}${path.slice(path.lastIndexOf('.'))}`;
        const copyPath = `${folder ?? path.slice(0, path.lastIndexOf('/'))}/${named}`;
        this.saving.set(true);
        try {
            const res = await firstValueFrom(this.ddocs.copy(
                copyPath, path, version, this.ddocSectionsToSend(this.asSent().html), this.ddocFootnotesToSend(),
            ));
            const said = [...pictureLines(0, res?.droppedPictures ?? 0), ...((res?.unknownFormats ?? []).length > 0 ? [FORMATS_NOT_SAVED] : [])];

            return { path: res?.path ?? copyPath, said };
        } catch (err: unknown) {
            const status = err instanceof HttpErrorResponse ? err.status : 0;
            const gone = declaredTypeOf(err) === ORIGINAL_GONE;
            throw new HostedSaveRefused(status === 404 && !gone ? 0 : status, refusalWords(err));
        } finally {
            this.saving.set(false);
        }
    }

    /**
     * The file as it is now, in place of the edits: the content and its version read again in one read. Edits are
     * discarded only after the person confirms it.
     */
    reload(): void {
        const go = (): void => {
            this.notice.set(null);
            this.dirty.set(false);
            this.loading.set(true);
            this.askForPlace();
            this.loadContent();
        };
        if (!this.dirty()) {
            go();

            return;
        }
        this.confirm.confirmDiscard(this.fileName()).subscribe(discard => {
            if (discard) go();
        });
    }

    /**
     * The edits saved as a new file next to the original, never over it: the binary write with overwrite off, so a
     * file of the chosen name is not replaced (409). The editor then edits the copy. Declined, the edits stay here.
     */
    async saveAsCopy(): Promise<void> {
        if (!this.copyable()) {
            this.toast.error('No copy can be made of this document here', this.keepEdits());

            return;
        }
        const original = this.target().path;
        const dir = original.slice(0, original.lastIndexOf('/'));
        const name = original.slice(original.lastIndexOf('/') + 1);
        const dot = name.lastIndexOf('.');
        const suggested = dot > 0 ? `${name.slice(0, dot)} (copy)${name.slice(dot)}` : `${name} (copy)`;
        const chosen = await this.dialogs.input({
            title:        this.notice() === 'deleted' ? 'The file was deleted' : 'Save your edits as a copy',
            label:        'Save your edits as a copy named',
            initialValue: suggested,
            confirmLabel: 'Save as a copy',
            cancelLabel:  'Keep editing',
            required:     true,
            validator:    v => (v.includes('/') ? 'A name, without a folder' : null),
        });
        if (chosen === null) return;
        const copyPath = `${dir}/${chosen.trim()}`;
        if (this.isDdoc()) {
            this.copyDdoc(copyPath, chosen.trim());

            return;
        }
        const binaryUrl = this.store.selectSnapshot(AppConfigState.manifest)?.vfs?.binaryWriteUrl;
        if (!binaryUrl) return;
        const sent = this.asSent();
        const stored = this.dtmplAdapter?.toStorage(sent.html) ?? sent.html;
        const form = new FormData();
        form.append('path', copyPath);
        form.append('overwrite', '0');
        if (this.source) form.append('copyOf', this.source);
        form.append('file', new Blob([stored], { type: this.node.mimeType ?? 'text/x-dtmpl' }), chosen.trim());
        this.http.post<{ id?: string; contentHash?: string | null }>(binaryUrl, form).pipe(
            takeUntilDestroyed(this.destroyRef),
        ).subscribe({
            next: res => {
                this.target.set({ path: copyPath, version: res?.contentHash ?? null });
                this.source = res?.id || this.source;
                this.notice.set(res?.contentHash ? null : 'unversioned');
                this.storedUpTo(sent);
                this.toast.success('Saved as a copy', chosen.trim());
            },
            error: (err: unknown) => {
                this.toast.error(refusalWords(err), chosen.trim());
            },
        });
    }

    /**
     * The edits as a new `.ddoc`, composed by the server from the original at the version this editor read - so no
     * edit made since is merged in - and never over a file. The editor then edits the copy.
     */
    private copyDdoc(copyPath: string, name: string): void {
        const version = this.target().version;
        if (version === null) return;
        const sent = this.asSent();
        this.ddocs.copy(copyPath, this.target().path, version, this.ddocSectionsToSend(sent.html), this.ddocFootnotesToSend())
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: res => {
                    this.sections = this.sections.saved(sent.html);
                    this.target.set({ path: res?.path ?? copyPath, version: res?.contentHash ?? null });
                    this.picturesNotSaved.set(res?.droppedPictures ?? 0);
                    this.formatsLeftOut(res);
                    this.notice.set(res?.contentHash ? null : 'unversioned');
                    this.storedUpTo(sent);
                    this.toast.success('Saved as a copy', name);
                },
                error: (err: unknown) => {
                    // No copy can be made from the original: the edits survive only as a download.
                    const fromOriginal = NO_COPY_FROM_ORIGINAL.includes(declaredTypeOf(err) ?? '');
                    this.toast.error(refusalWords(err), fromOriginal ? 'Download as .docx keeps your edits.' : name);
                },
            });
    }

    /** The file's name alone, as the header shows it: the folder it is in is not the editor's to show. */
    protected fileName(): string {
        return this.address !== null ? this.node.name : this.target().path.split('/').pop() ?? this.node.name;
    }

    private saveDdoc(): void {
        // Over a document that changed or went, or whose version was never read: never over it.
        const version = this.target().version;
        if (this.notice() !== null || version === null) {
            this.notice.set(this.notice() ?? 'unversioned');
            void this.saveAsCopy();

            return;
        }
        this.saving.set(true);
        const sent = this.asSent();

        this.ddocs.write(this.target().path, version, this.ddocSectionsToSend(sent.html), this.ddocFootnotesToSend())
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: res => this.savedDocument(res, sent),
                // The same reason the DTMPL save says this: a bare "Save
                // failed" hides the one thing the author needs, and a document
                // under a read-only folder refuses with the path in the
                // message.
                error: (err: unknown) => {
                    this.saving.set(false);
                    const status = err instanceof HttpErrorResponse ? err.status : 0;
                    if (status === 412 || status === 404) {
                        this.notice.set(status === 412 ? 'changed' : 'deleted');

                        return;
                    }
                    this.toast.error(this.errors.humanize(err), 'Save failed');
                },
            });
    }

    /**
     *  Was an unconditional close. The footer rendered "unsaved changes"
     * and Cancel threw them away without asking - the flag was shown to the
     * user and ignored by the code that discarded the work.
     *
     * `confirmDiscard` completes after one value, so a plain subscribe is
     * enough; there is nothing to unsubscribe from.
     */
    close(): void {
        if (!this.dirty()) {
            this.dialogRef?.close();

            return;
        }

        this.confirm.confirmDiscard(this.node.name).subscribe((discard) => {
            if (discard) this.dialogRef?.close();
        });
    }

    private fileContentUrl(): string | null {
        const manifest = this.store.selectSnapshot(AppConfigState.manifest);
        const tmpl = manifest?.vfs?.fileContentUrl;
        if (!tmpl) return null;
        return tmpl.replace('{path}', encodeURIComponent(this.target().path));
    }
}
