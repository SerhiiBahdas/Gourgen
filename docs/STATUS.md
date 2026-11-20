# Gourgen: capabilities and verification

Gourgen is a macOS workspace for scientific posters and research figures, with editable vector artwork, text, panel assembly, local recovery and print exports.

## Implemented

- Native macOS window, menu bar, open/save dialogs, offline loopback conversion engine.
- PDF page picker, SVG import, Gourgen project save/open, placement of PDF/SVG/image figures.
- Vector shapes and text remain selectable individually. Existing PDF groups are retained internally for clipping; user-created groups support explicit grouping and ungrouping.
- Selection by combined font family, font size, fill, stroke, line thickness, opacity, object type, and text. Font family matching ignores subset prefixes and style suffixes.
- Bulk presentation changes, precise nested transforms, move/resize/rotate, marquee and multiple selection, align/distribute, duplicate, stacking order, hide/lock, text search.
- Rectangle, ellipse, line, arrow, polyline/polygon, freehand, and multiline text creation. Edit Points moves anchors and curve handles and joins two open paths.
- Text replacement, wrapping, line spacing, and simple mixed formatting syntax for bold/italic/superscripts/subscripts; Greek/math symbol insertion.
- On-canvas text editing with a blinking caret, click placement, drag selection, character formatting, editing undo/redo, cancel, and one-step commit/undo. Double-click editing preserves the selected drawing tool. Text inside closed shapes and along lines/curves; editable inset, path start, baseline, and overflow indication.
- Visible pasteboard objects retained in projects and excluded or cropped at the page boundary in exports.
- Journal and poster presets, millimeter/point/inch geometry, panel lettering, panel grids, placed-figure replacement preserving the frame/annotations, preserved stroke widths during resizing, and a choice of fixed or scaling text sizes.
- Actionable document checks for final-size text, strokes, raster resolution, text overflow, unavailable embedded fonts, and page-edge/pasteboard content.
- Image crop, replace, estimated print resolution; clipping groups; guides and column generation; grid and grid snapping.
- Incremental undo/redo, native recovery file, editable project files; PDF/SVG/PNG/TIFF export and basic preflight.
- Absolute page angles measured from vertical, live drawing angle/length feedback, and smart guides during drawing, resizing and moving. Fixed-object alignment and exact spacing keep the reference in place. Smart guides are controlled in View and bypassed temporarily with Option.
- Original interface using macOS system fonts, neutral panels, and compact property controls. Documents and recovery drafts are stored locally.

## Verified during development

- Core tests: inverse/nested transforms, print units, combined matching, PDF subset font names, distribution, undo/redo mechanics, raster limits, ligature search.
- PDF tests: text/vector import, dimensions/vector ink on export, PNG pixels, TIFF DPI/LZW, bad pages, external resource/entity rejection.
- Interactive UI test: selected seven 13-point labels, changed their size in one action, and verified undo/redo restoring the values.
- Live editor checked for actual canvas updates, cancellation, and one-step undo/redo. Rectangle text rewrapped when its frame narrowed, kept its physical font size, and restored its earlier layout with undo. Circle wrapping and straight/circular/curved path text checked interactively.
- Caret checked with consecutive trailing spaces, backspace, typing after spaces, click placement between spaces, and blank final lines. Native Cmd-Q displayed Save / Don’t Save / Cancel; Cancel retained the active editing session. Recovery ordering and simulated disk failures have automated checks.
- Double-clicking text with V kept V selected and allowed character selection. Formatting only 50 in 450 left 4 on its original baseline; superscript/subscript changes and editing undo/redo were checked interactively.
- A line’s actual 20.56° angle was reported against vertical; setting 0° made it vertical. Drawing snapped to an existing endpoint, showed a visible endpoint guide, and remained free when Smart guides was switched off.
- Profiled a 1,648-object poster working copy. Typing no longer rescans the whole object tree or rebuilds the list/palette/inspector; drag updates are limited to animation frames, and parent transforms are captured before dragging.
- Placed two embedded-font vector plots and a simulated microscopy image; verified a/b/c labels, automatic label contrast, panel spacing, replacement retaining labels/frame, and resize retaining text and stroke sizes.
- Imported the supplied 2026 poster with 5,511 selectable elements. All four reference PDFs were converted and their output page sizes inspected.
- Visual comparison found and corrected original clipping, gradient, image alpha, and legacy Source Sans encoding problems.


- Resize calculations check snapped edges, opposite anchors, proportions and exclusion of selected objects from snap references. A nonuniformly stretched rectangle retains two-point horizontal and vertical strokes in PDF, PNG and TIFF export checks.

## File and rendering details

- PDF import reconstructs the chosen page as vector artwork, positioned text runs and images. Multiline blocks use an inferred wrap width when edited. Reflow text combines selected runs into one editable text box.
- Embedded font subsets retain their available glyphs. Gourgen repairs missing browser font tables and uses an installed fallback for new characters outside a subset’s coverage. Document checks identify fonts and characters for review.
- Bold, italic, superscript, subscript, font family and size apply to selected characters during live editing. Area text wraps within its shape. Path text follows its baseline. PDF and raster exports position path characters individually. SVG and projects retain textPath.
- PDF, SVG, PNG and TIFF exports use RGB color. PDF offers editable text or outlined text. TIFF uses LZW compression and explicit DPI metadata.
- Raster export supports up to 160 megapixels. Vector PDF/SVG retain physical page dimensions at every poster size.
- The packaged app targets the build Mac’s architecture and uses a local development signature. Source and dependency credits accompany the application.
