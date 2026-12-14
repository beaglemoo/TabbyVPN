package main

import (
	"context"
	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const sample = `[Interface]
PrivateKey = AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=
Address = 10.64.2.3/32,fc00::1/128
DNS = 10.64.0.1
[Peer]
PublicKey = AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=
AllowedIPs = 0.0.0.0/0,::/0
Endpoint = 127.0.0.1:51820`

func TestConfig(t *testing.T) {
	a, s, e := parse(sample)
	if e != nil || !strings.Contains(s, "allowed_ip=10.64.0.1/32") {
		t.Fatal(e)
	}
	for _, bad := range []string{sample + "\nPostUp = run", sample + "\n[Peer]", strings.Replace(sample, "127.0.0.1", "example.com", 1), strings.Replace(sample, "AQE", "%", 1)} {
		if _, _, err := parse(bad); err == nil {
			t.Fatal("accepted invalid config")
		}
	}
	tun, _, err := netstack.CreateNetTUN(a, nil, 1280)
	if err != nil {
		t.Fatal(err)
	}
	d := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	defer d.Close()
	if err = d.IpcSet(s); err != nil {
		t.Fatal(err)
	}
	if err = d.Up(); err != nil {
		t.Fatal(err)
	}
}
func browser() string {
	for _, channel := range []string{"Chrome Beta", "Chrome"} {
		for _, root := range []string{"ProgramFiles", "LOCALAPPDATA", "ProgramFiles(x86)"} {
			if os.Getenv(root) == "" {
				continue
			}
			path := filepath.Join(os.Getenv(root), "Google", channel, "Application", "chrome.exe")
			if _, err := os.Stat(path); err == nil {
				return path
			}
		}
	}
	return ""
}
func flags(dir, proxy, target string) []string {
	return []string{"--user-data-dir=" + dir, "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--disable-extensions", "--disable-sync", "--disable-quic", "--disable-background-networking", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--proxy-server=" + proxy, "--proxy-bypass-list=<-loopback>", "--incognito", target}
}

func TestBrowser(t *testing.T) {
	if os.Getenv("TEST_BROWSER") == "" {
		t.Skip()
	}
	l, e := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	proxy := "socks5://" + l.Addr().String()
	args := flags(filepath.Join(t.TempDir(), "profile"), proxy, "https://tabby.invalid/")
	cmd := exec.Command(browser(), append([]string{"--headless", "--dump-dom"}, args...)...)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cmd.Process.Kill(); cmd.Wait() }()
	l.SetDeadline(time.Now().Add(10 * time.Second))
	for {
		c, err := l.Accept()
		if err != nil {
			t.Fatal(err)
		}
		c.SetDeadline(time.Now().Add(time.Second))
		var buf [260]byte
		io.ReadFull(c, buf[:3])
		c.Write([]byte{5, 0})
		io.ReadFull(c, buf[:5])
		n := int(buf[4])
		io.ReadFull(c, buf[:n])
		c.Close()
		if string(buf[:n]) == "tabby.invalid" {
			break
		}
	}
	if verify(context.Background(), "socks5://127.0.0.1:0", "", standardCheck) != "" {
		t.Fatal("bypassed failed proxy")
	}
}
