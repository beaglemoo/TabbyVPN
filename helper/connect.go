package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"golang.org/x/sys/windows"
	"net"
	"strings"
	"time"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

// Two processes using one device key against one peer would steal each
// other's WireGuard return path. Windows releases the lock on process exit.
func reserve(key string) func() {
	name, _ := windows.UTF16PtrFromString(fmt.Sprintf("Local\\TabbyVPN-peer-%x", sha256.Sum256([]byte(key))))
	lock, err := windows.CreateMutex(nil, false, name)
	if err != nil {
		if lock != 0 {
			windows.CloseHandle(lock)
		}
		return nil
	}
	return func() { windows.CloseHandle(lock) }
}

type tunnel struct {
	entry, endpoint string
	proxy, location string
	close           func()
}

func countryMatches(expected, actual string) bool {
	normalize := func(s string) string {
		switch strings.ToLower(strings.TrimSpace(s)) {
		case "united kingdom", "uk":
			return "uk"
		case "usa", "united states", "united states of america":
			return "usa"
		}
		return strings.ToLower(strings.TrimSpace(s))
	}
	return expected == "" || normalize(expected) == normalize(actual)
}

func tryServer(ctx context.Context, raw []byte, country string) (*tunnel, string) {
	addresses, settings, err := parse(string(raw))
	if err != nil {
		return nil, "Use a single-server Mullvad WireGuard file with IPv4 and a numeric endpoint."
	}
	_, tail, _ := strings.Cut(settings, "public_key=")
	public, _, _ := strings.Cut(tail, "\n")
	release := reserve(public)
	if release == nil {
		return nil, "This WireGuard server is already in use."
	}
	keep := false
	defer func() {
		if !keep {
			release()
		}
	}()
	tun, stack, err := netstack.CreateNetTUN(addresses, nil, 1280)
	if err != nil {
		return nil, "Could not create a private network."
	}
	dev := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	if dev.IpcSet(settings) != nil || dev.Up() != nil {
		dev.Close()
		return nil, "Could not start WireGuard."
	}
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		dev.Close()
		return nil, "Could not open a local proxy."
	}
	route := &tunnel{proxy: "socks5://" + l.Addr().String(), close: func() { l.Close(); dev.Close(); release() }}
	keep = true
	go serve(l, stack, "10.64.0.1:1080")
	if !route.verify(ctx, country) {
		route.close()
		return nil, "Mullvad could not verify this exit. Check the server and subscription."
	}
	return route, ""
}

func (id identity) connect(configs [][]byte, country string) (*tunnel, string) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	if country == "" {
		return tryServer(ctx, configs[0], country)
	}
	// Give the direct route a head start. Keep slower exits from blocking
	// a verified alternative and close every losing tunnel.
	results := make(chan *tunnel)
	total := 0
	start := func(delay time.Duration, attempt func() *tunnel) {
		total++
		go func() {
			select {
			case <-ctx.Done():
				return
			case <-time.After(delay):
			}
			route := attempt()
			select {
			case results <- route:
			case <-ctx.Done():
				if route != nil {
					route.close()
				}
			}
		}()
	}
	for i, raw := range configs {
		start(time.Duration(i)*1200*time.Millisecond, func() *tunnel {
			route, _ := tryServer(ctx, raw, country)
			return route
		})
	}
	if id.Countries[country].Socks != "" {
		start(2500*time.Millisecond, func() *tunnel { return id.multihop(ctx, country) })
	}
	for range total {
		select {
		case route := <-results:
			if route != nil {
				return route, ""
			}
		case <-ctx.Done():
			return nil, fmt.Sprintf("Timed out verifying %s. No page opened.", country)
		}
	}
	return nil, fmt.Sprintf("No verified exit in %s. No page opened. Refresh locations or try again.", country)
}
