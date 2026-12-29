# Vega Hello World (`com.erwiensamantha.vegahelloworld`)

A standalone React Native for Vega (RN 0.83) Hello World application targeting **Amazon Fire TV Vega OS 2.0**.

## Quick Deploy to Your Fire TV

1. Download `vegahelloworld_armv7.vpkg` from the [Releases](https://github.com/erwiensamantha/esy/releases) page onto a macOS or Ubuntu computer on the same Wi-Fi as your Fire TV.
2. Enable **TCP/IP (Network) Debugging** on your Fire TV (*Settings → My Fire TV → Developer Options*).
3. Connect and launch:

```bash
vega exec vda connect <FIRE_TV_IP>
vega device list
vega run-app vegahelloworld_armv7.vpkg com.erwiensamantha.vegahelloworld.main -d <DSN>
```

> Or upload `vegahelloworld_armv7.vpkg` to **Amazon Appstore Live App Testing** in the Amazon Developer Console to push it to your Fire TV over the cloud.

## Build From Source

```bash
npm install
npm test
npm run build:release
```

Compiled `.vpkg` packages are generated in `build/<arch>-release/`.
