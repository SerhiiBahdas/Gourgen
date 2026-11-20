# GitHub release

The Apple silicon release targets macOS 27 or later. Keep the application version in `package.json` aligned with the release tag and the names of the artifacts.

## Prepare the Mac download

1. Run the JavaScript and Python tests. Build the Mac application using the corresponding source archive and its `REBUILD.md` instructions. That archive includes exact upstream source versions, hashes, and native build recipes.
2. Set `GOURGEN_CODESIGN_IDENTITY` to your Developer ID Application identity when packaging. Send the signed ZIP to Apple's notarization service and staple the ticket to `Gourgen.app`. Follow [Apple's distribution instructions](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution) and [notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow).
3. Recreate the distribution ZIP with the stapled application, `INSTALL.txt`, and `THIRD-PARTY-LICENSES/`. Update the ZIP's signing status in `INSTALL.txt` and generate the final checksums. From the folder containing the files, run:

   ```sh
   shasum -a 256 Gourgen-0.1.0-macos-arm64.zip Gourgen-0.1.0-source.tar.gz > SHA256SUMS.txt
   shasum -a 256 -c SHA256SUMS.txt
   ```

4. Extract the resulting ZIP and test Finder launch, project save/reopen, and PDF/PNG/TIFF export. Check that everything in the source archive matches the shipped version. Test the downloaded and quarantined ZIP on another supported Mac when possible.
5. Push the source and create a draft GitHub release tagged `v0.1.0` from the reviewed commit. Attach the Mac ZIP, matching source archive, and `SHA256SUMS.txt`. Record the supported Mac, minimum macOS version, and signing status in the release notes. [GitHub release instructions](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).

A locally signed package is available for testing. A public Mac download should pass Apple's Gatekeeper checks after signing and notarization.

## Release assets

| File | Contents |
| --- | --- |
| `Gourgen-0.1.0-macos-arm64.zip` | Gourgen.app, installation instructions, and third-party licenses |
| `Gourgen-0.1.0-source.tar.gz` | Matching application source, dependency sources, license notices, build inputs, recipes, and rebuild instructions |
| `SHA256SUMS.txt` | SHA-256 checksums of the two archives |

GitHub generates archives for the tagged application repository automatically. Upload the matching source archive as a separate asset and keep it available alongside the binary. [AGPL section 6](https://www.gnu.org/licenses/agpl.html#section6).

The packager uses macOS system frameworks and bundles the remaining runtime dependencies. `GOURGEN_MIN_MACOS` changes the advertised minimum when the complete native dependency set has been rebuilt and verified for that macOS version.
