# ESY TV — Fire TV app for Vega OS

Created with **Vega OS App Creator**. This ZIP is the *project source*, not a
.vpkg — the .vpkg is produced by Amazon's official Vega tools on your computer
(macOS 10.15+ or Ubuntu 20.04+; Windows/WSL are not supported by the Vega SDK).

Package ID: `com.esy.tv` · Main component: `com.esy.tv.main` · Version 1.0.0 (build 1)

## 1. Install the Vega Developer Tools (once)

```bash
curl -fsSL https://sdk-installer.vega.labcollab.net/get_vvm.sh | bash && source ~/vega/env
vega --version
```

## 2. Prepare this project

Unzip, then in the project folder:

```bash
npm install
vega project install --fix   # align dependency versions with your installed SDK
vega project doctor          # check the project against your SDK
```

If your SDK's template differs (SDK versions move fast), generate a fresh
official template and copy `App.tsx`, `src/`, `manifest.toml` and
`assets/` from this ZIP into it:

```bash
vega project generate --template hello-world --name ESYTV --packageId com.esy.tv --outputDir ./ESYTV
```

## 3. Build the .vpkg

```bash
npx react-native build-vega --build-type Release --build-version 1.0.0 --build-number 1
```

For a physical Fire TV device use the armv7 package:
`build/armv7-release/esy-tv_armv7.vpkg`
(aarch64 = Vega Virtual Device on Apple Silicon, x86_64 = Virtual Device on Intel/Linux).

## 4. Install & launch on Fire TV / Virtual Device

```bash
vega virtual-device start    # optional: test without hardware first
vega device install-app --packagePath build/armv7-release/esy-tv_armv7.vpkg
vega device launch-app --appName com.esy.tv.main
```

## 5. Publish

Submit the release .vpkg through the Amazon Developer Console (same app
listing process as Fire OS). Your manifest already registers
`com.amazon.category.main`, which Amazon requires to launch and submit.
For updates, both version and build number must be higher than the last submission.

## Official sources (checked 29 Dec 2026)

- Install tools: https://developer.amazon.com/apps-and-games/blogs/2026/07/guide-to-building-for-fire-tv-on-vega-os
- Build your app: https://developer.amazon.com/docs/vega/0.21/build-an-app.html
- CLI reference: https://developer.amazon.com/docs/vega/0.23/cli-tools
- Manifest: https://developer.amazon.com/docs/vega/0.21/app-manifest.html
- SDK/OS 2.0 release notes: https://developer.amazon.com/docs/vega/2.0/vega-release-notes
- Submit: https://developer.amazon.com/docs/vega/0.21/app-submission

## ESY TV — live TV notes

- **Playlist source:** `https://nexonic-technologies.github.io/nexonic-iptv/playlists/countries/id.m3u` (Nexonic IPTV Indonesia, https://nexonic-technologies.github.io/nexonic-iptv/countries/id/).
  The app fetches it on launch, caches the last good channel list, and can refresh
  or change the source in Settings. To change the default, edit
  `DEFAULT_PLAYLIST_URL` in `src/config.ts`.
- **Playback:** HLS live streams use Vega's official MSE path — `VideoPlayer` +
  `KeplerVideoSurfaceView` from `@amazon-devices/react-native-w3cmedia` with
  Shaka Player. One-time setup: follow Amazon's "Play adaptive content
  (HLS/DASH) with Shaka Player" guide to add the Vega Shaka build under
  `src/w3cmedia/shakaplayer` before building
  (https://developer.amazon.com/docs/vega/0.23/media-player-shaka-player).
  Media services and the internet privilege are already declared in
  `manifest.toml` (see https://developer.amazon.com/docs/vega/0.22/media-player-setup).
- **Favorites / Recently Watched** persist via Amazon's AsyncStorage port.
- **Testing:** build a Debug .vpkg, install on the Vega Virtual Device or a
  Vega OS Fire TV, and try a few channels. A channel that will not play may be
  region-limited by its broadcaster or temporarily unavailable — the app shows
  a friendly message with retry/next-channel actions.
- **Rights & publishing caution:** the playlist links to streams offered free
  by their broadcasters (Nexonic IPTV hosts and proxies no video). Personal
  sideloading is one thing; publishing to the Amazon Appstore is another —
  Appstore review and having the rights to distribute each channel are your
  responsibility. This app does not bypass region limits, DRM, or paywalls.
