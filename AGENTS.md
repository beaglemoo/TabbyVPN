# TabbyVPN contributor guide

Work on a feature branch. Keep the Chrome extension in extension/, the Windows native host in helper/ and the installer in helper/setup/. The extension package must contain only the explicit file list in build.ps1. The Windows binary is distributed separately.

Run node --test routing.test.cjs and .\build.ps1 -Offline on Windows. Use only synthetic accounts in fixtures. Never check in device data, live logs, installed profiles, signing keys or private configuration. Keep release materials under dist/. See STORE.md for provider, signing and publication checks.
