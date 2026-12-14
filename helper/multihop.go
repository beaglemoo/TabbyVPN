package main

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"net"
	"net/netip"
	"strings"
	"time"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

// Resolve each exit inside WireGuard. Only Mullvad's internal proxy subnet
// is eligible, even if DNS returns other addresses.
func exitAddress(ips []string) string {
	for _, ip := range ips {
		addr, err := netip.ParseAddr(ip)
		if err == nil && netip.MustParsePrefix("10.124.0.0/16").Contains(addr) {
			return net.JoinHostPort(addr.String(), "1080")
		}
	}
	return ""
}

func (id identity) multihop(parent context.Context, country string) *tunnel {
	for _, name := range []string{"Bulgaria", "Netherlands", "Sweden", "UK"} {
		entry, ok := id.Countries[name]
		if !ok || name == country || len(entry.Backup) == 0 {
			continue
		}
		for _, peer := range entry.Backup {
			key, err := base64.StdEncoding.DecodeString(peer.Pubkey)
			if err != nil {
				continue
			}
			release := reserve(hex.EncodeToString(key))
			if release == nil {
				continue
			}
			route := id.via(parent, country, peer)
			if route == nil {
				release()
				return nil
			}
			stop := route.close
			route.close = func() { stop(); release() }
			route.entry = name
			return route
		}
	}
	return nil
}
func (id identity) via(parent context.Context, country string, entry relay) *tunnel {
	exit := id.Countries[country]
	if exit.Socks == "" {
		return nil
	}
	a, s, err := parse(string(id.serverConfig(entry)))
	if err != nil {
		return nil
	}
	tun, stack, err := netstack.CreateNetTUN(a, []netip.Addr{netip.MustParseAddr("10.64.0.1")}, 1280)
	if err != nil {
		return nil
	}
	d := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	if d.IpcSet(s+"allowed_ip=10.124.0.0/16\n") != nil || d.Up() != nil {
		d.Close()
		return nil
	}
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	exits := append([]relay{exit}, exit.Backup...)
	results := make(chan *tunnel)
	for _, r := range exits {
		go func() {
			route := probeExit(ctx, stack, r, country)
			select {
			case results <- route:
			case <-ctx.Done():
				if route != nil {
					route.close()
				}
			}
		}()
	}
	for range exits {
		select {
		case route := <-results:
			if route != nil {
				stop := route.close
				route.close = func() { stop(); d.Close() }
				return route
			}
		case <-ctx.Done():
			d.Close()
			return nil
		}
	}
	d.Close()
	return nil
}

func probeExit(ctx context.Context, stack *netstack.Net, r relay, country string) *tunnel {
	if r.Country != country || !strings.HasSuffix(r.Socks, ".relays.mullvad.net") {
		return nil
	}
	ips, err := stack.LookupContextHost(ctx, r.Socks)
	if err != nil {
		return nil
	}
	target := exitAddress(ips)
	if target == "" {
		return nil
	}
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil
	}
	go serve(l, stack, target)
	proxy := "socks5://" + l.Addr().String()
	route := &tunnel{proxy: proxy, close: func() { l.Close() }}
	if !route.verify(ctx, country) {
		l.Close()
		return nil
	}
	return route
}
