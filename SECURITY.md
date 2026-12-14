# Security and support

For security reports, use GitHub private vulnerability reporting on this repository when enabled. If unavailable, use the publisher contact on the Chrome Web Store listing or ask for a private contact in Issues without posting exploit details.

For ordinary bugs include the extension and companion versions, Windows and Chrome versions, expected behaviour and reproduction steps using example.com. Redact account numbers, cookies, keys, IP addresses, browsing history and device names. Never upload mullvad.dat, WireGuard profiles or browser profile files.

Install only the companion from the matching project release. Check the Windows digital signature and compare the SHA-256 digest against the published checksums. Report mismatches privately. The extension controls the regular Chrome profile proxy. Other local applications can access the loopback port while a route is active. See README.md for route scope and known limitations.
