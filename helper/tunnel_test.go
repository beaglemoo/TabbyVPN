package main

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"io"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

func TestLocalWireGuardRelay(t *testing.T) {
	start := func(addr netip.Addr, config string) (*device.Device, *netstack.Net) {
		tun, stack, err := netstack.CreateNetTUN([]netip.Addr{addr}, nil, 1280)
		if err != nil {
			t.Fatal(err)
		}
		dev := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
		t.Cleanup(dev.Close)
		if err = dev.IpcSet(config); err != nil {
			t.Fatal(err)
		}
		if err = dev.Up(); err != nil {
			t.Fatal(err)
		}
		return dev, stack
	}
	server, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	client, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	peer, remote := start(netip.MustParseAddr("10.64.0.1"), fmt.Sprintf("private_key=%x\nlisten_port=0\npublic_key=%x\nallowed_ip=10.64.2.3/32\n", server.Bytes(), client.PublicKey().Bytes()))
	state, err := peer.IpcGet()
	if err != nil {
		t.Fatal(err)
	}
	_, rest, _ := strings.Cut(state, "listen_port=")
	port, _, _ := strings.Cut(rest, "\n")
	fixture := strings.NewReplacer("51820", port, "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=", base64.StdEncoding.EncodeToString(client.Bytes()), "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=", base64.StdEncoding.EncodeToString(server.PublicKey().Bytes())).Replace(sample)
	a, s, err := parse(fixture)
	if err != nil {
		t.Fatal(err)
	}
	_, stack := start(a[0], s)
	upstream, err := remote.ListenTCPAddrPort(netip.MustParseAddrPort("10.64.0.1:1080"))
	if err != nil {
		t.Fatal(err)
	}
	defer upstream.Close()
	go func() {
		c, err := upstream.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		io.Copy(c, c)
	}()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go serve(l, stack, "10.64.0.1:1080")
	c, err := net.Dial("tcp4", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(5 * time.Second))
	msg := strings.Repeat("tabby", 1500)
	if _, err = c.Write([]byte(msg)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, len(msg))
	if _, err = io.ReadFull(c, buf); err != nil || string(buf) != msg {
		t.Fatal("relay failed", err)
	}
}
