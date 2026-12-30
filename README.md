# Polydon

A Windows desktop asset browser built with Rust, Electron and Three.js, with live links to Blender, Unreal and 3ds Max.

## Install on Windows x64

Download the newest **Polydon-Setup** file from [Releases](https://github.com/daim1993/polydon-releases/releases/latest), run it and follow the setup wizard. Open Polydon from the Start menu or desktop. The installer includes the runtime, Rust binaries, Blender connector and 24 starter assets. Browsing local files works offline. Online libraries require internet access. Blender is optional and installed separately.

This build is unsigned. Windows may show an unknown-publisher warning. Uninstall through Windows Settings → Apps → Installed apps. Library preferences and downloaded assets are preserved. The optional Blender add-on can be removed through Blender Preferences.

Polydon checks for a new version when it opens and every few hours, downloads it in the background and installs it when you close the app. Turn this off, or check yourself, in Preferences → Updates.

## Run from source on Windows

Install Node.js, Rust with Cargo and Windows curl. In the cloned folder run

```powershell
npm ci
npm run starter
npm start
```

The optional `npm run starter` downloads 24 Poly Haven assets for the demo and smoke tests. You can skip it and add your own folders. Double-click **Polydon.cmd** to launch. It rebuilds whatever changed since the last start.

## Using the library

**Folders.** Choose **Add folder** to index local or mounted folders. Files are read in place and never moved. The index is saved, so the library opens immediately, then Polydon checks the disk for changes. Changes made while it is open appear by themselves. Remove a folder with **×** or in Preferences. Original files stay on disk.

**Search.** Press **Ctrl F** and type. Small typos are fine. These filters can be combined, and a leading minus excludes:

| Type | To find |
| --- | --- |
| `tag:wood` | Your tags and the Poly Haven catalog's tags |
| `color:brown` | Assets whose preview is mostly that color |
| `ext:fbx` `kind:material` | One format or type |
| `res:>=4k` `size:>50mb` | Texture resolution from the file name, or total size |
| `in:kitchen` | Part of a folder name |
| `is:favorite` `is:untagged` | Favorites, or assets you haven't tagged |

The bookmark in the search box saves a search to the sidebar. **Filters** offers the same choices with counts.

**Organize.** Click, Ctrl-click or Shift-click to select, or right-click for every action. **F** favorites, **T** tags, **C** adds to a collection and **S** finds similar assets. Similarity compares the colors, layout and surface detail of preview images. It does not recognize objects. **Duplicates** finds main files with identical contents.

**View.** Hover a card to turn the asset in place. Press **Space** for the viewer, which has clay, color, normal, UV and wireframe views, lighting from any HDRI in your library with a matching shadow, exposure, animation playback, mesh statistics and 4K image export. Materials can be shown on six shapes, tiled and displaced. HDRIs show test spheres. The viewer opens glTF, GLB (including Draco and Meshopt), OBJ, FBX, STL and PLY. Other formats such as .blend, .max and .c4d stay searchable and draggable.

**Blender.** Install the connector from Preferences and restart Blender once. It needs Blender 4.2 or newer under Program Files/Blender Foundation.

- **Send to Blender** (B) adds the selection to the open Blender window. Models land on the 3D cursor. One material goes onto the selected objects.
- Drop a material card on the 3D viewport in Object Mode, then click a mesh with the eyedropper. Esc cancels. Hold Shift while dragging to use the original files instead.
- **Export .blend** writes a packed file. Several assets become a Blender asset library with catalogs, tags and previews. Save it in a folder listed under Blender's File Paths → Asset Libraries.
- Packed occlusion/roughness/metallic maps, gloss maps and DirectX normals are wired automatically. Occlusion and displacement maps are not connected.

**Unreal.** Drop a card on the Unreal Editor, or press U to import without placing. Assets go to Content/Polydon with a material built from each texture set. A dropped model stands where the middle of the level view meets the scene, a material goes onto the selected actors (or a new sphere) and an HDRI lights the level's Sky Light. Ctrl+Z in Unreal removes what was placed. Once per project, turn on the Python Editor Script Plugin, then Edit → Project Settings → Python → Enable Remote Execution. Unreal must run on the same computer. STL and PLY files are not supported by Unreal.

**3ds Max.** Install the connector from Preferences and restart 3ds Max once. It needs 3ds Max 2022 or newer that has been started before.

- Drop a model where it should stand, or a material on the object that should get it. An HDRI becomes the environment map. **M** sends the selection to the open 3ds Max.
- Max can't open glTF, so Polydon converts those models to FBX and rebuilds their materials as Physical Materials. Animation is not converted. FBX, OBJ and STL files are imported as they are.
- Textures that had to be split or extracted are kept in `%APPDATA%/polydon/max-textures`. Keep that folder while scenes use them.

Hold Shift while dragging to drop the original files into any program.

**Online.**

- **Online → All sources** searches Poly Haven, ambientCG, Sketchfab and Khronos together. Select a source to narrow your search. Load more results at the bottom of the list. Poly Haven can fall back to the bundled catalog. The starter library contains 24 [Poly Haven](https://polyhaven.com/) assets.
- Download 1K Poly Haven assets, 1K ambientCG materials and HDRIs, and Khronos sample GLBs into Downloads/Polydon. Check the license on the asset page before using it. Double-click a Sketchfab card to see the creator and license, download through your Sketchfab account, then choose **Import downloaded file** for ZIP, GLB or FBX. Credits are saved alongside the model. Import the matching file to keep the attribution accurate.
- Online queries go to the relevant search providers. Thumbnails load from their servers. Web, Fab, CGTrader and TurboSquid buttons open a Google search in your default browser. Local search stays on your computer.

## Releasing an update

Double-click **Release.cmd**, or run `npm version minor` and `git push --follow-tags`. The version tag starts `.github/workflows/build.yml`, which tests Polydon on Windows, builds the installer, installs it, tests that copy, and only then adds it to this repository's Releases and to [polydon-releases](https://github.com/daim1993/polydon-releases). Installed copies update from polydon-releases. A failed test publishes nothing.

One-time setup for automatic updates. Without it, releases only appear in this repository:

1. Create a **public** repository named `polydon-releases` with a README.
2. Create a [fine-grained access token](https://github.com/settings/personal-access-tokens/new) limited to `polydon-releases`, with **Contents: Read and write**.
3. In this repository, open Settings → Secrets and variables → Actions and add it as `RELEASES_TOKEN`. Renew it before it expires, or releases will stop.

## Development

To build the offline installer on Windows x64, run `npm ci`, `npm run starter` and `npm run dist`. The installer is written to `dist/`. Run `node installed_test.js` to check the unpacked application or pass the path to an installed Polydon.exe as its argument.

Install Node.js, Rust with Cargo and Windows curl. Run `npm install`, then `npm start`. The build script checks the user Cargo bin directory automatically. Rebuild after editing Rust or renderer sources. Close Polydon before rebuilding on Windows.

- `npm test` runs the Rust tests, the interface tests with isolated profiles, and the Unreal, 3ds Max and drag and drop links against stand-ins for those programs. These need Python, and the drag test moves the mouse.
- `npm run test:scale` builds a pretend library of 100,000 assets in the temporary folder and measures it.
- `npm run test:blender` checks the connector, material setup and exports in your newest Blender.

Rust handles scanning, the saved index, search, duplicates and similarity. Electron's main process handles files, thumbnails, downloads, native drags, Blender and Unreal. The sandboxed renderer uses Three.js and keeps only the visible cards in the page.

Your data is in `%APPDATA%/polydon`: `library.json` holds favorites, tags, collections and saved searches, and is the file to back up. `max-textures` holds images that 3ds Max scenes may use. `index.json`, `looks.json` and `thumbnails` are caches and can be deleted.
