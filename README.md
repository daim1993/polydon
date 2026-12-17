# Polydon

A Windows desktop asset browser built with Rust, Electron and Three.js, with an optional Blender connector.

## Getting started on Windows

Install Node.js, Rust with Cargo and Windows curl. In the cloned folder run

```powershell
npm ci
npm run starter
npm start
```

The optional `npm run starter` downloads 24 Poly Haven assets for the demo and smoke tests. You can skip it and add your own folders. After building, double-click **Polydon.cmd** to launch.

## Using the library

- Choose **Add folder** to index local or mounted folders. The scanner reads files in place. Cloud placeholders may download as previews load. Refresh after changing files on disk. Click **×** beside a folder or use Preferences to remove it from the index. Original files stay on disk.
- The grid uses resized image thumbnails. Models and HDRIs over 8 MiB without preview images show a format and size badge. Double-click to load the full preview.
- Search names, paths and formats with **Ctrl F**. Click a card and press **Space** or double-click it. Use the arrow keys to move between assets. Drag to orbit, scroll to zoom, and press **Tab** on a material to see the base texture repeated.
- Drag a card to transfer the primary file. Drag individual files from the inspector for native file transfer. Destination applications control support for dropped files.
- **Export to Blender** uses a local Blender installation under Program Files/Blender Foundation to write a separate .blend file. The exporter supports glTF, GLB, OBJ, FBX, STL and PLY models, standard PBR image sets, and HDR/EXR environments. It preserves existing model materials and assigns detected maps to unmaterialed meshes. Packed channels and unusual naming conventions may require adjustments.
- Drop a library card onto Blender 4.2+ installed under Program Files/Blender Foundation. The first drag installs the connector for your Windows user. Save your work and restart Blender once. Alternatively, choose Preferences → Install connector now before opening Blender. The installer backs up existing saved preferences as userpref.before-polydon.blend before enabling the add-on.
- Drop a **material card** into the 3D viewport in Object Mode. Click the target mesh with the eyedropper to replace its active material. Esc or right-click cancels. Use Material Preview or Rendered shading to see the texture. HDRIs replace the scene world. Card drags use temporary .polydon manifests containing local paths. Hold Shift when starting a drag or use individual files for native transfer. Turn off Automatic Blender connector in Preferences to stop automatic installation and use native drags exclusively.
- **Online → All sources** searches Poly Haven, ambientCG, Sketchfab and Khronos together. Select a source to narrow your search. Load more results at the bottom of the list. Poly Haven can fall back to the bundled catalog. The starter library contains 24 [Poly Haven](https://polyhaven.com/) assets.
- Download 1K Poly Haven assets, 1K ambientCG materials and HDRIs, and Khronos sample GLBs into Downloads/Polydon. Check the license on the asset page before using it. Double-click a Sketchfab card to see the creator and license, download through your Sketchfab account, then choose **Import downloaded file** for ZIP, GLB or FBX. Credits are saved alongside the model. Import the matching file to keep the attribution accurate.
- Online queries go to the relevant search providers. Thumbnails load from their servers. Web, Fab, CGTrader and TurboSquid buttons open a Google search in your default browser. Local search stays on your computer.

## Development

Install Node.js, Rust with Cargo and Windows curl. Run `npm install`, then `npm start`. The build script checks the user Cargo bin directory automatically. Rebuild after editing Rust or renderer sources. Close Polydon before rebuilding on Windows.

- `cargo test --release` checks filename classification.
- `npm test` runs an Electron smoke test with an isolated profile. Set TEST_DOWNLOAD=yes to include a live Poly Haven download.
- `node inspect.js` writes starter manifests for `node check-blender.js`, which checks Blender 5.3 registration, material setup and three exports in the temporary directory.

Rust handles scanning, grouping, dependency matching and indexed text search. Electron handles filesystem dialogs, downloads, native drags and Blender launch. The sandboxed renderer uses Three.js for interactive previews. The index is rebuilt in memory on launch. Unsupported preview formats such as .blend, .max and .c4d remain searchable and draggable. No machine-learning search or paid-provider connections are included.

