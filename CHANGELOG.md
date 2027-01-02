# Changelog

All notable changes to `@coolms/dtmpl-angular` are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

This file starts at the first version of the package. Nothing is published
yet; entries are written in the same commit as the work they describe.

## Unreleased

- **A paragraph stays with the next one, and its lines on one page, where its style in the file says so**: the editor is told
  which styles do. A heading of such a file could stand alone at the foot of a page.
- **The paper of a document stands on the editor's Layout tab** (its size, its orientation and its margins), and its
  footnotes and preview on View. The strip under the page that held them is gone, and so is the Page setup window of a
  phone, which has the same tabs. Read mode has no tabs: the preview stands beside the zoom there and the footnotes in the
  page's menu. The footnotes can be put away in a document that has some.
- **A preview that is opened again shows the text as it stands**, also what was typed while it was closed; it showed the text
  of before until the next key. The look of the site is asked for once, also on a site without a theme.
- **A Word file whose save was refused can be saved as a copy from the page it is drawn in** (`HostedEditor.copy`): the edits on
  the screen as a new file beside it, or in the folder the page names, over the version opened. The page offered Reload alone,
  which gives the edits up. None is offered once the file is deleted, since the copy is made from it.
- **A Word file opens where the person left it**: the line at the top, how far it was scrolled across and the zoom, for reading as
  for editing, on a phone and in a wide window each its own. Where the application remembers places (`EDITOR_PLACES`); it is
  kept for the person and never in the file. A `.dtmpl` has no such place.
- **A Word file can be read and saved at an address its page names** (`EditorHost.address`), for a file somebody shared,
  which has no path among the person's own. No copy is offered of one, since there is no place beside it; the page can
  ask for the file with the changes made in it.
- **The Word dialog hands the editor the look of a document's styles** (`paragraphStyles[].inherited`, `.shownSpacing`,
  `.shownIndent`, `.shownAlign`, `.shownContextual`) and which of them the document uses (`.inUse`), so that the list of
  styles can show a sample of each and a style chosen is seen at once.
- **A template is a stored text in every host**: where the host gives no translation of the widgets, the editor is told so
  all the same. It then opens a template that it cannot give back whole for reading only, as it does in a host with one.
- **The Word dialog hands the editor a document's tab stops and defaults**: each paragraph style's tab stops and which
  style is the default (`paragraphStyles[].tabs`, `.default`), the default tab interval (`defaultTabStop`) and the
  document's own font and size (`documentDefaults`), as the server reads them; each checked, and anything that is not one
  is left out. The editor then places a tab at its stop and its boxes show the values in effect.
- **Formatting that a save left out is told**: a text pasted from another Word document is saved, and what this document
  has no format for (small caps, the borders of a paragraph) is not. A line over the text says so, once, and again only
  for another format or more places of one. An answer without `unknownFormats` changes nothing.
- **A copy names the file it was made from**: Save as a copy carries `copyOf`, the id of the file that was open, and after a
  copy the id of that copy. A server that does not know the field passes over it.
  Where the read of the text says which file it was, that one is named: another may have come to the same path since the
  list was drawn.
- **Nothing is taken as saved that was not**: text typed while a save was on its way, a late picture, a note or another
  paper counted as saved though the save did not hold it. It stays unsaved now and goes with the next save. Drawn in a
  page, which takes the file as saved after every save, the editor takes no typing while one is on its way.
- **Each section of a document keeps its own paper, headers and footers when a section break is deleted, moved or
  copied**: a save then says which section of the file each one was (`was`), and the text before a deleted break is of
  the section after it, as in Word. They were paired by their place alone, so every section behind the break took the
  paper and the headers of another, and the last one's were lost. Needs the @coolms/editor-angular that keeps a break's
  value, and a server that reads `was`; with an earlier server a save is what it was.
- **Pictures that a document cannot hold are named**: one line says how many pictures of a paste did not come in, and how
  many a save or a copy left out of the file (`droppedPictures`). Nothing was said before. The line for a paste needs the
  @coolms/editor-angular that counts them (`picturesLeftOut`).
- **A Word file offers only what the server can do with it**: Download as Word, Download as PDF, the preview beside the
  text and Save as a copy are not offered for a .docx or a .dotx, whose endpoints do not make them. Where a save is
  refused, the notice says to copy the text to be kept before reloading or closing.
- **A Word file opens with the Word tools** (profile `word`): a .docx or .dotx in the dialog has Word's marks,
  alignment, indents, line spacing, headings, lists, quote, table, page break, footnote, math and pictures, and no code
  block, callout, source or form field; a template keeps the document builder. Both count as paged (paper, preview).

- **The footnotes show only where a document has some**, or once Footnotes is chosen in the menu; a document without
  any no longer carries an empty Footnotes panel.

- **A Word file's own paragraph styles are offered in the editor**: the read's `paragraphStyles` (id and name) go to the
  editor's style list, so a paragraph takes one of the file's styles by its id.

- The downloads are in a Download menu. Drawn in a host page, the editor hands them to the page's bar and draws no row of its own. On a narrow screen one menu holds the downloads, the footnotes and the page setup.
- The side by side preview is switched beside the zoom, and is not offered on a narrow screen.

- The description and the README name the files the editor opens today: `.dtmpl` templates and Word documents.

- **A document window as narrow as a phone gives its space to the page**: the footnotes and the page setup are in a menu
  at the top, and the preview is drawn in place of the editor, not beside it.

- **A file with things placed on the page opens for editing**, with one line the first time it is edited ("Floating
  tables may move when you edit."), from the kinds the server names (`placed`). Why a file is read only is said once: in the host's bar
  where there is one, else above the page.

- **Drawn in a host page, the document editor names the file once**: the host's bar does, and its own title is left out.

- **What a Word file loses is said once**: where the server names it in a whole sentence, the line is that sentence, with
  how many times it was met. Before, the sentence was followed by itself again.

- **A Word file the server opens read-only stays read-only**: when the server answers a reason (`readOnlyReason`: it
  holds floating tables, anchored images or shapes, text boxes it cannot yet keep through a save), the editor says the
  sentence above the page, edits nothing and offers no Save; drawn in a host, it tells the host why instead of
  registering a save.

- **The document editor drawn in a host page** (`EDITOR_HOST` from `@coolms/ui-angular`): a page that draws the
  editor bar draws the document editor in place of its dialog. It then draws no Close, fullscreen, Cancel or Save of
  its own; it tells the host once the file is read that it can save (or why it cannot), and each time the edits
  change; it saves a template or a document over the version the host names (If-Match), asking for elevation first
  where the file is not writable; and it follows the host's read only in place. As a dialog it is unchanged.
  Requires `@coolms/ui-angular` 2.0.0-alpha.9 (the editor host) and `@coolms/editor-angular` 2.0.0-alpha.6 (read only).

- **katex 0.18.11, through the editor.** The peer `@coolms/editor-angular` is now `^2.0.0-alpha.3`, the first release
  with katex `^0.18.11`, so what a consumer installs no longer carries GHSA-238p-pmpm-9mq7 (low; prototype pollution
  that bypasses `trust`); its line is off the advisories list. Formulas render as before (katex 0.18 renames five
  classes, and the editor loads the stylesheet of the same version).
- **A refused copy says the server's words.** Save as a copy, for a template and for a `.ddoc`, reads `refusalWords`
  from `@coolms/core-angular`: a declared problem says its `detail`, anything else "Something went wrong. Try again."
  The editor's own "A file with that name exists", "The copy could not be saved", "The original was deleted, so no
  copy can be made from it" and "The version you opened is no longer kept, so no copy can be made from it" are gone.
  For the two refusals that mean no copy can be made from the original at all, `/errors/document/original-gone` and
  `/errors/document/version-not-kept`, the toast keeps its second line, "Download as .docx keeps your edits." The peer
  dependency on `@coolms/core-angular` is now `^2.0.0-alpha.7`, the first release with the rule.
### Fixed

- A document, `.dtmpl` or `.ddoc`, is saved only over the version it was
  read at. The editor reads the content and its version (`contentHash`) in
  one read, and every save sends that version as `If-Match`. A file saved
  by someone else since is refused (412), and one deleted since is not made
  again (404). The editor says so and offers Reload or Save as a copy, and
  never retries or merges on its own. A read that names no version is never
  saved over. Before, a save overwrote whatever was there, so of two people
  editing one file the later save silently replaced the earlier one.
- Save as a copy never replaces a file of that name (409), and the editor
  then edits the copy. A `.dtmpl` copy is the editor's own text, written
  with overwrite off. A `.ddoc` copy is composed by the server from the
  original at the version the editor read plus its edits, so no edit made
  since is merged in. There is no copy of a `.ddoc` that is gone or that
  named no version; the notice says that Download as .docx keeps the edits.
- `DdocDocumentService.write()` takes the version to save over, and
  `read()` answers it (`DdocRead`); `copy()` is new.
- A document whose read failed, `.dtmpl` or `.ddoc`, opens no editor: the
  notice says it could not be read and offers Reload, and Save is off.
  Before, both left an empty, editable editor, and its Save wrote over the
  file (for a `.ddoc`, over its first section).

### Changed
- Colour fallbacks follow the design tokens: muted text and the danger colour take the values they hold since v0.6.0.

- **`engines.node` names exactly the Node lines CI runs.** It moves from
  `^22.22.3 || ^24.15.0 || >=26` to `^22.22.3 || ^24.15.0 || ^26.0.0`: Node 27
  and later are not declared until CI runs them. Within each line the floor is
  the highest one any package in the lockfile declares. CI checks both, from
  the matrix and the lockfile. The published code does not change.

- The package declares its own toolchain (the Angular compiler, ng-packagr,
  TypeScript, ESLint) as devDependencies. It had none: inside the CoolMS
  workspace it borrowed the admin application's node_modules through a
  symlink, so a clean checkout - CI among them - could not lint or build it
  (`eslint: not found`). Nothing a consumer installs changes.

### Added

- The package, extracted from the admin theme's shell: `DtmplEditorDialogComponent`
  (the editor for `.dtmpl` and `.ddoc` sources over the CoolMS editor bridge -
  split preview, paper, footnotes, Word and PDF download), `DdocDocumentService`
  with the native document format's mime, section join and split, footnote
  references and paper rules, `DdocFootnotesPanelComponent`,
  `DocumentPageSizeService` and `DocumentPreviewService`, and
  `provideDtmplEditors()`, which registers the dialog with `FileEditorRegistry`
  for `text/x-dtmpl` and for `application/x-coolms-document+json`.
- `DTMPL_CONTENT_ADAPTER`, the token through which a host supplies the widget
  translation. A `.dtmpl` body stores `{widget:media:UUID ...}` tokens and what
  one resolves to is the application's business; the dialog renders without
  translation when nothing provides an adapter, instead of requiring the
  content module the admin happens to have.
