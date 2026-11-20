# Development and dependency credits

Gourgen’s editor, interface, data model, selection filters, undo commands, local server and packaging scripts were written for this project, with assistance from a coding agent. Requirements came from scientific poster and figure editing workflows and locally supplied PDF examples.

The editor uses public SVG, PDF, HTML, CSS and JavaScript interfaces. Text layout and path text use browser geometry and typography APIs. Private poster examples serve as local verification inputs; application releases contain the software and its corresponding source.

## Dependencies

- PyMuPDF / MuPDF: AGPL-3.0; public PDF parsing, rendering, and conversion APIs. Preserve their producer attribution in outputs. <https://pymupdf.io/licensing>
- fontTools: MIT; Unicode cmap reconstruction and glyph outlines. <https://github.com/fonttools/fonttools>
- CairoSVG: LGPL-3.0-or-later. Cairo: LGPL-2.1 or MPL-1.1. Both provide vector SVG/PDF rendering. <https://cairosvg.org/>
- Pillow: MIT-CMU; image decoding, mask compositing, TIFF output. <https://python-pillow.github.io/>
- pywebview: BSD-3-Clause; macOS system webview and native file dialogs. <https://github.com/r0x0r/pywebview>
- PyObjC: MIT; Python bindings to macOS Cocoa/WebKit. <https://pyobjc.readthedocs.io/>
- PyInstaller: GPL with a bootloader exception permitting application distribution. <https://pyinstaller.org/>

Python packages are installed from PyPI. The Mac build uses pywebview’s platform hook to package its local bridge scripts. macOS provides the system webview, window controls, and UI fonts. The Gourgen icon was drawn for the project. Fonts extracted from a PDF stay with that user’s document.

Gourgen derives a Unicode lookup table from the publicly released Source Sans 2.010 font under the SIL Open Font License 1.1. The source URL, version, hash, and license are in `public/font-maps/`. The table helps recover text in older PDFs.
