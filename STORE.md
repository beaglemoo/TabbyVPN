# TabbyVPN 0.5.0 release checklist

## Chrome Web Store listing

**Name** TabbyVPN

**Summary** Route selected hostnames through Mullvad in your current Chrome window. Requires the Windows helper and Mullvad subscription.

**Description**

Choose a Mullvad exit for a website and open it in your current Chrome window. Save an automatic rule to reconnect when you visit again. Pin the cat icon to see the current hostname, last verified location and number of open connections.

Requires Windows x64, a separate TabbyVPN Companion download from GitHub Releases and a paid Mullvad subscription. Setup guides you through installing the companion and registering a device. TabbyVPN is independent of Mullvad and Google.

TabbyVPN checks tab URLs locally to match routes, restore saved sites and show the toolbar badge. You can grant access for an exact hostname to enable automatic routing or add [VPN] to matching tab titles. Websites can see and change their own titles. The companion sends your account number directly to Mullvad for authentication and stores the device key under Windows user encryption.

All regular tabs visiting the same exact hostname share its exit. Other hostnames, including subdomains and embedded resources, normally connect directly. Existing connections, browser caches, DNS and WebRTC can expose your normal connection. Automatic routing applies to top-level GET requests and blocks other top-level methods on saved sites. Incognito is unsupported. This is not a whole-device VPN or a kill switch.

## Store dashboard

- Use English and the Productivity or appropriate privacy category currently available. The extension is free. Disclose the required paid Mullvad subscription and Windows companion prominently.
- Privacy URL https://github.com/beaglemoo/TabbyVPN/blob/main/PRIVACY.md
- Support URL https://github.com/beaglemoo/TabbyVPN/issues
- Leave the optional homepage blank. Confirm anonymous access to both URLs before review.
- Use extension/128.png, dist/tile.png and dist/listing.png, dist/routes.png and dist/companion.png. Screenshots show the packaged interface with fictional examples.
- Single purpose is routing user-selected websites through a Mullvad connection. Review authentication information, website content including titles, web history including URLs and domains, and IP and location information used for exit verification against the current dashboard definitions. No advertising, analytics, sale or unrelated use. Review Limited Use and certify only after verifying compliance.
- tabs reads active, restored and matching tab URLs to show route status, populate the popup, restore rules and manage routing when tabs close.
- scripting adds or removes an optional title prefix on approved sites.
- proxy applies an exact-host PAC script in the regular profile. Unrelated hosts use DIRECT.
- storage stores rules, title preferences, last checked device count and temporary tab ownership.
- nativeMessaging communicates with the local Windows companion for device registration, account checks and verified WireGuard exits.
- declarativeNetRequestWithHostAccess redirects approved main-frame GET visits through a local verification screen and blocks other top-level methods. Optional HTTP and HTTPS host permissions are requested for the chosen hostname.
- All extension code ships in the ZIP. The separate native companion is downloaded by the user and installed outside Chrome. No downloaded code runs in the extension.

## Private reviewer instructions

Use Windows x64 with Chrome and a clean test profile. Install the extension, select Download for Windows on the setup page, run the matching signed installer and return to the setup tab. Enter the dedicated test subscription provided in the private dashboard fields. Never include real credentials in this repository. Choose a location and Open Mullvad check. Confirm mullvad_exit_ip is true and the selected country matches. Close the check tab. Open https://example.com/ through the popup, grant site access for automatic routing, check the VPN badge, then pause the rule in Routes. Close routed tabs to stop the connection. Remove the test device afterwards.

## Release order

1. Confirm ownership of beaglemoo/TabbyVPN. If the name changes, update the extension download URL, store preview assertion and dashboard links before building. Create the public GitHub repository with main as the default branch, enable Issues and private vulnerability reports and review source and history before pushing. To omit local author metadata start with the source ZIP in a fresh repository.
2. Run the offline build and tests in README.md. Upload only dist/TabbyVPN-store.zip as a new unpublished Chrome Web Store draft. Record the assigned item ID. Keep the same listing for updates.
3. In a separate clean Windows checkout of that exact commit, set the environment variables below to the assigned ID and the thumbprint of a trusted code-signing certificate available in the current user certificate store. Use the PowerShell command below. Never commit certificates or key material.

```powershell
if ($env:TABBY_STORE_ID -cnotmatch '^[a-p]{32}$' -or !$env:TABBY_SIGNING_CERT) { throw 'Store ID and certificate required' }
.\build.ps1 -Offline -ExtensionId $env:TABBY_STORE_ID -SigningThumbprint $env:TABBY_SIGNING_CERT
```

4. Verify signatures, installer registration and rollback on a clean Windows VM. A default build without the store ID uses the unpacked folder ID and will fail for store users. Publish TabbyVPN-Setup.exe, ThirdParty.txt and SHA256SUMS.txt as GitHub Release v0.5.0. Include the two ZIPs if publishing the full checksum list. Keep the exact tag and installer filename. Do not publish credentials or the dist directory.
5. Verify the download link from a signed-out browser. On a clean test profile check install, update, uninstall, proxy conflicts, restart, access denial, tunnel failure and account removal. Check DNS, WebRTC and embedded content separately. Use a dedicated review subscription. Check current [store policies](https://developer.chrome.com/docs/webstore/program-policies/policies) and [submission instructions](https://developer.chrome.com/docs/webstore/publish) before submitting. Store approval is pending.
