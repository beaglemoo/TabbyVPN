# TabbyVPN privacy policy

Effective 14 December 2026

TabbyVPN routes pages you select through your Mullvad connection. The developer receives no browsing logs, analytics, credentials or saved site lists from the software. There is no TabbyVPN account.

Check account sends your number through the same helper to Mullvad to compare your current subscription and registered devices against the saved key and address. This check does not register or change any device. Chrome stores only the checked device name, registered device count and check time locally for the usage display. The number, access token and full account response are not saved.

When you choose Connect Mullvad the extension passes your account number to the local Windows helper. The helper sends it over HTTPS to api.mullvad.net for sign-in and uses a short-lived access token to register a locally generated public key. TabbyVPN does not save the number or token. The private key, assigned address, device name and country list are saved in mullvad.dat using Windows user encryption. Connecting or refreshing locations fetches the public relay list directly from Mullvad. Connecting tests an exit through the tunnel. Forgetting a device removes local data only. Remove the named device on Mullvad to revoke it.

If you enable tab titles for a hostname, TabbyVPN stores that preference locally. It checks matching background tabs too and changes the page title to show [VPN] while routed. The site can read that change and the title may appear in browser history. A page can also change its own title. Use the toolbar to check routing.

TabbyVPN reads active tab URLs locally to match hostnames for the toolbar badge and to populate the address in the popup. Badge checks do not log URLs or send them to the helper. Chrome handles navigation and may record URLs in the temporary handoff page and normal browsing history. The extension asks the helper for an exit by name without sending the browsing URL. The helper relays SOCKS requests through Mullvad. The regular profile shares cookies, history and sign-ins. Private keys stay on the computer. Optional imported WireGuard files are stored as plain text under your Windows user account.

The helper connects to the WireGuard peer specified by your file. Only use configurations obtained from Mullvad. It sends a check through the tunnel to am.i.mullvad.net or ipv6.am.i.mullvad.net when testing or opening an exit, obtaining the exit location and verification result. A fallback may connect through an intermediate Mullvad server in a different country. Mullvad handles routed traffic, including destination names. Websites receive ordinary browser requests. Their privacy practices apply. See [Mullvad's policies](https://mullvad.net/en/help/privacy-policy).

The extension stores selected hostnames and exit names locally in Chrome and uses dynamic browser rules for automatic visits. Forget removes a site's settings. Removing the extension clears its storage and rules. Active routes associate tab IDs with hostnames and exit names in Chrome session storage. Chrome receives a proxy script matching these hosts across regular tabs. Other hosts connect directly. Downloads, browser history and user-supplied configurations may persist. Uninstalling the helper leaves configurations in place for you to delete.

TabbyVPN uses this information only for the routing features described here. It does not sell user data or use it for advertising. Use the support channel on the Chrome Web Store listing for privacy enquiries.


The setup screen checks the operating system, CPU architecture and local companion version on your computer. Choosing Download for Windows contacts GitHub and its download infrastructure. They receive ordinary request metadata such as your IP address and requested release. See the [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

The use of information received from Google APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. The extension checks URLs of active, restored and matching background tabs locally to resume routes and update the toolbar or opted-in title. The website can see its own changed title. These checks do not build a browsing log.
