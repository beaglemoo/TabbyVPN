# TabbyVPN

Choose a Mullvad exit for a website in Chrome or Chrome Beta on Windows x64. TabbyVPN routes the exact hostname across all regular tabs. Unrelated domains, including third-party embeds, normally connect directly.

Requires an active Mullvad subscription and the Windows companion. Independent project, unaffiliated with Mullvad or Google. This is a preview. Public downloads depend on a matching GitHub release and Chrome Web Store listing.

## Installation from the Chrome Web Store

1. Add TabbyVPN to Chrome and pin the cat icon. Setup opens in a new tab.
2. Choose **Download for Windows**. The link opens the matching GitHub release asset. Run TabbyVPN-Setup.exe and confirm installation for your Windows account. No administrator access or PowerShell is needed. Leave the setup tab open while it detects the companion. If setup is closed, reopen it from the toolbar.
3. Enter your Mullvad number in the extension setup tab. Keep it out of GitHub, issue reports and screenshots. TabbyVPN registers one device. A previously linked companion skips this step.
4. Select **Open Mullvad check** and verify the exit country. To open another site, click the toolbar cat, enter the URL, choose an exit and select **Open in new tab**.
5. When the popup requests a companion update, close routed tabs and repeat step 2. Your saved device stays in place.

See [privacy](PRIVACY.md), [security and support](SECURITY.md) and the [MIT licence](LICENSE). The companion includes separate third-party licence notices.

## Remember a route after restart

Choose an exit, tick **Always route this site through this exit** and allow access for that exact hostname. This saves immediately and attempts to connect the matching current tab. Old suggestions stay suggestions until you enable them. Changing the exit while checked updates the saved rule if there is no conflicting active route. Unticking pauses future automatic connections.

On restart TabbyVPN checks restored tabs against automatic rules and verifies the exit again. Discarded tabs wait until loaded. Cached pages and existing connections may have already used the normal network. Check the toolbar before relying on the route. Refresh the page after connection to request it again.

## Show the route inside a tab

On a routed page, open the cat menu and select **Show [VPN] in tab titles**. Allow access for that hostname. Matching tabs display **[VPN] Reddit** while the route is active. Select **Hide [VPN] in tab titles** to undo it. Pinned tabs hide titles. Pages can read, overwrite or imitate the prefix, and it can linger after extension reload or access revocation. Check the toolbar for status and refresh the page to clear a stale title.

## Connection and device counts

The popup counts open TabbyVPN sessions and distinct routed hostnames. Multiple tabs and sites can share one exit. Open **Manage Mullvad device**, expand **Manage device** and use **Check account** to refresh the registered device count. The five slots are shared across the Mullvad account. The count includes offline registered devices and is a timestamped snapshot. Updating the Windows helper is required for this count.

## Scope

If multiple countries stop connecting, open Manage Mullvad device, expand Manage device and select Check account after entering your number. The check verifies the subscription and saved key without registering a second device.

Optional manual setup works independently. Download single-server IPv4 profiles from the [Mullvad generator](https://mullvad.net/en/account/wireguard-config) and extract the .conf files into `%LOCALAPPDATA%\TabbyVPN\Routes`. Use separate keys for simultaneous routes.

Manual opens create a tab in the same regular window and use existing cookies and sign-ins. Automatic visits continue in the originating tab. The route covers new proxy-eligible requests to that exact hostname in every regular tab and window. Pin TabbyVPN in Chrome. The toolbar shows VPN for a matching route, ! for an unavailable route and no badge otherwise. Click it to see the current hostname and last verified exit. This reflects the proxy rule and cannot confirm individual requests. Each tab that starts a route keeps it until closed, even if you navigate elsewhere. The last such tab closing removes the route. A conflicting exit for the same hostname is refused.

Other hostnames, including subdomains, third-party embeds, redirects and login providers, connect directly unless separately routed. Incognito is outside the routing scope. Existing connections, cached responses, WebRTC and DNS may reveal the ordinary connection. This mode does not provide whole-tab isolation. The proxy script uses DIRECT for unrelated sites. Do not use it on a network requiring proxy auto-discovery. TabbyVPN refuses conflicting Chrome controllers and explicit Windows user proxies.

If a direct connection is slow or unavailable, TabbyVPN can enter through a different Mullvad country and use a Mullvad SOCKS proxy in the requested country. It checks the requested country via Mullvad over IPv4 or IPv6. The helper uses an in-process WireGuard device with private routes to [Mullvad SOCKS5](https://mullvad.net/en/help/socks5-proxy). It checks the Mullvad exit over HTTPS before launching. Chrome uses a local SOCKS proxy for each routed hostname, with no direct fallback for that hostname. No system network settings are changed. A prior system VPN still affects your traffic. Other local processes can use the temporary loopback port while open.

Automatic rules use Chrome network redirects for top-level HTTP(S) GET requests in the original profile. A temporary extension page resumes the request in place after verification. Other matching top-level methods are blocked. Embedded resources, service worker responses, speculative traffic, external apps, cached pages and existing connections may bypass interception. Do not rely on automatic routing as a kill switch. Removing site access, disabling TabbyVPN or browser policy can defeat routing. URL fragments and form state may be lost. The original tab may already have contacted the site. A browser proxy does not guarantee that all browser or WebRTC traffic is tunnelled.

## Remove

Close the routed tabs. Note the device name under Manage Mullvad device, forget the local key and remove the matching device at Mullvad. Remove TabbyVPN Windows helper under Windows Settings, Apps, Installed apps and remove the extension from Chrome. The uninstaller preserves mullvad.dat and Routes if still present.

## Development and unpacked builds

On Windows x64 install Go 1.27.5 or compatible, Node.js and PowerShell. Run these commands from the checkout.

```powershell
node --test routing.test.cjs
.\build.ps1 -Offline
python check.py
```

Enable developer mode at chrome://extensions and load the extension directory. Run the local dist/TabbyVPN-Setup.exe for that checkout. The local build is unsigned. An unpacked ID depends on the source path. The installer registers one extension ID per Windows user. Disable previous copies before switching, then reinstall the matching companion. Chrome preferences stay with the old ID.

For optional headless UI tests and screenshots, install Python Playwright and Pillow and run python store_preview.py then python store_art.py. The preview defaults to Chrome Beta and accepts TABBY_BROWSER as an executable path. smoke.py requires a disposable clean Windows profile and modifies native host registration. Reserve live tests for a dedicated test account.

See [release instructions](STORE.md) for preparing separate Chrome and GitHub packages. Do not publish the default local installer.
