# Gourgen

Gourgen is a free, open-source Mac editor for scientific figures and posters. Assemble panels from vector plots and images, edit labels on the canvas, and export at the exact dimensions your journal or printer needs.

## Install on a Mac

The packaged build targets **Apple silicon Macs running macOS 27 or later**. To check your Mac, choose **Apple menu → About This Mac** and look for an Apple chip and the macOS version.

1. Open **Releases** in this repository and download the macOS arm64 ZIP from the latest signed release.
2. Double-click the ZIP in Finder and drag **Gourgen.app** into **Applications**.
3. Open **Gourgen** from Applications or Spotlight. The app includes the runtime and conversion libraries.

The first public installer is pending Developer ID signing and Apple notarization. For a local build now, use [Build from source](#build-from-source). Each binary release includes a matching source archive and SHA-256 checksums.

## Make a figure or poster

- **Set the page size.** Choose a journal or poster preset, enter dimensions in points, inches, or millimeters, or drag the artboard edges around your artwork.
- **Place and arrange panels.** Import PDF or SVG artwork, place images, and add panel letters. Use smart guides or set exact gaps around a fixed panel. Replace a plot while retaining its frame and annotations.
- **Edit the details.** Double-click a label to edit text on the canvas, use **Select matching** to change many labels or strokes at once, or use **Edit Points (N)** to adjust anchors and curves. Add text inside a shape or along a path.
- **Save and export.** Save an editable `.gourgen` project. Export the page or selected artwork as PDF, SVG, PNG, or TIFF. For PNG and TIFF, choose a transparent, white, or page-color background. Use **Check document** to review text, line weights, and image resolution at final size.

Gourgen processes documents on your Mac. It keeps a local recovery draft while you edit. Imported PDFs preserve editable text where possible. Check labels and symbols after import, especially if the source PDF uses subset fonts.

## Tutorials

| Video | What you can try | Watch |
| --- | --- | --- |
| Editing figures with Gourgen | Assemble four notebook plots, fix their labels and replace one plot after layout. | Coming soon |
| Making posters with Gourgen | Build a conference poster from paper figures and check the PDF at print size. | Coming soon |

## Build from source

From this repository on an Apple silicon Mac, install [Xcode Command Line Tools](https://developer.apple.com/xcode/resources/) and [Homebrew](https://brew.sh/). Then run:

```sh
brew install python@3.12 node cairo
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm test
npm run test:pdf
npm run build
open dist/Gourgen.app
```

The build creates a locally signed app in `dist/`. To run the source directly, use `.venv/bin/python desktop.py`. To develop the editor in a browser, run `npm start` and open `http://127.0.0.1:4873`.

See the [release instructions](docs/GITHUB-RELEASE.md) for creating a downloadable Mac build and its corresponding source archive. See [capabilities and verification](docs/STATUS.md) for format details and testing.

## Report an issue or request a feature

Open an issue in this repository. For a bug, include your Gourgen and macOS versions, the steps to reproduce it, and what you expected to happen. For a feature request, describe the figure or poster task you are trying to complete. Use a shareable example if an attachment would help.

## License

Gourgen is licensed under the [GNU Affero General Public License, version 3 only](LICENSE). See [development and dependency credits](docs/PROVENANCE.md) for attribution. Binary releases include the bundled licenses, corresponding source, and instructions for rebuilding.
