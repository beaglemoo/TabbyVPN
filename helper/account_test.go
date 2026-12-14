package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestLink(t *testing.T) {
	old := apiClient.Transport
	defer func() { apiClient.Transport = old }()
	calls := 0
	var device string
	expiry := "2099-01-01T00:00:00Z"
	apiClient.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.mullvad.net" || r.URL.Scheme != "https" {
			t.Fatal("destination")
		}
		calls++
		body := ""
		switch r.URL.Path {
		case "/auth/v1/token":
			body = `{"access_token":"mock_token"}`
		case "/www/relays/wireguard/":
			if r.Header.Get("Authorization") != "" {
				t.Fatal("public endpoint received auth")
			}
			body = `[{"active":true,"country_name":"Sweden","ipv4_addr_in":"192.0.2.1","pubkey":"AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI="}]`
		case "/accounts/v1/accounts/me":
			if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer mock_token" {
				t.Fatal("account status request")
			}
			body = fmt.Sprintf(`{"expiry":%q}`, expiry)
		case "/accounts/v1/devices":
			if r.Header.Get("Authorization") != "Bearer mock_token" {
				t.Fatal("auth")
			}
			if r.Method == "GET" {
				body = "[" + device + `,{"pubkey":"other"}]`
				break
			}
			if device != "" {
				t.Fatal("unexpected registration")
			}
			var in struct{ Pubkey string }
			json.NewDecoder(r.Body).Decode(&in)
			body = fmt.Sprintf(`{"name":"Test device","pubkey":%q,"ipv4_address":"10.64.1.2/32"}`, in.Pubkey)
			device = body
		default:
			t.Fatal("unexpected endpoint")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	path := filepath.Join(t.TempDir(), "test.dat")
	if link(path, "invalid") == nil || calls != 0 {
		t.Fatal("invalid format")
	}
	if err := link(path, "0000 0000 0000 0000"); err != nil {
		t.Fatal(err)
	}
	if link(path, "0000000000000000") == nil || calls != 3 {
		t.Fatal("duplicate")
	}
	id, e := loadDevice(path)
	if e != nil || id.Name != "Test device" || len(id.routes()) != 1 {
		t.Fatal("device read")
	}
	encrypted, _ := os.ReadFile(path)
	raw, _ := protect(encrypted, false)
	if bytes.Contains(encrypted, []byte(id.Key)) || bytes.Contains(raw, []byte("0000000000000000")) || bytes.Contains(raw, []byte("mock_token")) {
		t.Fatal("credential retention")
	}
	if _, _, e = parse(string(id.config("@Sweden"))); e != nil {
		t.Fatal(e)
	}
	if id.config("@Unknown") != nil {
		t.Fatal("bad country")
	}
	if count, err := id.validate("0000000000000000"); err != nil || count != 2 {
		t.Fatalf("device count %d, error %v", count, err)
	}
	device = strings.Replace(device, "10.64.1.2", "10.64.1.3", 1)
	if _, err := id.validate("0000000000000000"); err == nil || !strings.Contains(err.Error(), "does not match") {
		t.Fatal("address mismatch")
	}
	expiry = "2000-01-01T00:00:00Z"
	if _, err := id.validate("0000000000000000"); err == nil || !strings.Contains(err.Error(), "run out") {
		t.Fatal("expired account")
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(encrypted, after) {
		t.Fatal("validation changed saved device")
	}
}
func TestPublicRelays(t *testing.T) {
	if os.Getenv("TEST_RELAYS") == "" {
		t.Skip()
	}
	relays, err := countries()
	if err != nil || len(relays) < 2 {
		t.Fatal(err)
	}
	t.Log(len(relays), "available countries")
}
