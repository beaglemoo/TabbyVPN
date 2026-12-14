package main

import (
	"bytes"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const apiRoot = "https://api.mullvad.net"

var apiClient = &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

type relay struct {
	Active  bool
	Country string `json:"country_name"`
	IP      string `json:"ipv4_addr_in"`
	Socks   string `json:"socks_name"`
	Backup  []relay
	Pubkey  string
}
type identity struct {
	Name, Address, Key string
	Countries          map[string]relay
}

func api(endpoint, token string, body, out any) error {
	method := "GET"
	var payload []byte
	if body != nil {
		method = "POST"
		payload, _ = json.Marshal(body)
	}
	req, err := http.NewRequest(method, apiRoot+endpoint, bytes.NewReader(payload))
	if err != nil {
		return errors.New("Invalid API request.")
	}
	req.Header.Set("User-Agent", "TabbyVPN/0.3")
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := apiClient.Do(req)
	if err != nil {
		return errors.New("Mullvad could not be reached. Check your connection.")
	}
	defer res.Body.Close()
	reader := io.LimitReader(res.Body, 4<<20)
	if res.StatusCode/100 != 2 {
		var problem struct{ Code string }
		json.NewDecoder(reader).Decode(&problem)
		switch {
		case problem.Code == "MAX_DEVICES_REACHED":
			return errors.New("All five device slots are in use. Manage devices on Mullvad before retrying.")
		case res.StatusCode == 401 || res.StatusCode == 403:
			return errors.New("Mullvad declined sign-in. Check the account number and subscription.")
		case res.StatusCode == 429:
			return errors.New("Too many requests. Wait a few minutes and try again.")
		}
		return fmt.Errorf("Mullvad returned HTTP %d. Check your account and device slots.", res.StatusCode)
	}
	if json.NewDecoder(reader).Decode(out) != nil {
		return errors.New("Unexpected response from Mullvad.")
	}
	return nil
}

func countries() (map[string]relay, error) {
	var all []relay
	if err := api("/www/relays/wireguard/", "", nil, &all); err != nil {
		return nil, err
	}
	result := map[string]relay{}
	for _, r := range all {
		ip, err := netip.ParseAddr(r.IP)
		key, e := base64.StdEncoding.DecodeString(r.Pubkey)
		if !r.Active || r.Country == "" || err != nil || !ip.Is4() || e != nil || len(key) != 32 {
			continue
		}
		r.Backup = nil
		first, ok := result[r.Country]
		if !ok {
			result[r.Country] = r
			continue
		}
		if len(first.Backup) < 2 && first.IP != r.IP {
			first.Backup = append(first.Backup, r)
			result[r.Country] = first
		}
	}
	if len(result) == 0 {
		return nil, errors.New("No active Mullvad countries found.")
	}
	return result, nil
}

func protect(data []byte, encrypt bool) ([]byte, error) {
	if len(data) == 0 {
		return nil, errors.New("Missing device data.")
	}
	in := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	var err error
	if encrypt {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return bytes.Clone(unsafe.Slice(out.Data, out.Size)), nil
}

func loadDevice(path string) (identity, error) {
	var id identity
	data, err := os.ReadFile(path)
	if err != nil {
		return id, err
	}
	raw, err := protect(data, false)
	if err != nil {
		return id, err
	}
	err = json.Unmarshal(raw, &id)
	return id, err
}
func saveDevice(path string, id identity) error {
	raw, err := json.Marshal(id)
	if err != nil {
		return err
	}
	data, err := protect(raw, true)
	if err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(path), "device-")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, err = temp.Write(data)
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temp.Name(), path)
}

func authenticate(number string) (string, error) {
	number = strings.ReplaceAll(number, " ", "")
	if !regexp.MustCompile("^[0-9]{16}$").MatchString(number) {
		return "", errors.New("Enter your 16-digit Mullvad account number.")
	}
	var auth struct {
		Token string `json:"access_token"`
	}
	if err := api("/auth/v1/token", "", map[string]string{"account_number": number}, &auth); err != nil {
		return "", err
	}
	if auth.Token == "" {
		return "", errors.New("Mullvad did not return an access token.")
	}
	return auth.Token, nil
}

func (id identity) validate(number string) (int, error) {
	key, err := base64.StdEncoding.DecodeString(id.Key)
	if err != nil {
		return 0, errors.New("Invalid saved key.")
	}
	private, err := ecdh.X25519().NewPrivateKey(key)
	if err != nil {
		return 0, errors.New("Invalid saved key.")
	}
	token, err := authenticate(number)
	if err != nil {
		return 0, err
	}
	var account struct{ Expiry time.Time }
	if err = api("/accounts/v1/accounts/me", token, nil, &account); err != nil {
		return 0, err
	}
	if account.Expiry.IsZero() {
		return 0, errors.New("Mullvad did not return a subscription date.")
	}
	if !account.Expiry.After(time.Now()) {
		return 0, errors.New("Mullvad reports that this account has run out of time.")
	}
	var devices []struct {
		Pubkey  string
		Address string `json:"ipv4_address"`
	}
	if err = api("/accounts/v1/devices", token, nil, &devices); err != nil {
		return 0, err
	}
	for _, d := range devices {
		if d.Pubkey == base64.StdEncoding.EncodeToString(private.PublicKey().Bytes()) && d.Address == id.Address {
			return len(devices), nil
		}
	}
	return 0, errors.New("The saved device key or address does not match this account.")
}

func link(path, number string) error {
	name, _ := windows.UTF16PtrFromString("Local\\TabbyVPN-Register")
	lock, err := windows.CreateMutex(nil, false, name)
	if lock != 0 {
		defer windows.CloseHandle(lock)
	}
	if err != nil {
		return errors.New("Another registration is running.")
	}
	if _, err = os.Stat(path); !os.IsNotExist(err) {
		return errors.New("A device is already saved. Reopen this page.")
	}
	token, err := authenticate(number)
	if err != nil {
		return err
	}
	exits, err := countries()
	if err != nil {
		return err
	}
	key, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return errors.New("Unable to generate a device key.")
	}
	public := base64.StdEncoding.EncodeToString(key.PublicKey().Bytes())
	var d struct {
		Name, Pubkey string
		Address      string `json:"ipv4_address"`
	}
	err = api("/accounts/v1/devices", token, map[string]any{"pubkey": public, "hijack_dns": false}, &d)
	if err != nil {
		return err
	}
	p, err := netip.ParsePrefix(d.Address)
	if err != nil || !p.Addr().Is4() || d.Pubkey != public || d.Name == "" {
		return errors.New("Unexpected device response. Check Mullvad devices before retrying.")
	}
	id := identity{d.Name, d.Address, base64.StdEncoding.EncodeToString(key.Bytes()), exits}
	if saveDevice(path, id) != nil {
		return fmt.Errorf("Couldn't save device %s. Remove it on Mullvad before retrying.", d.Name)
	}
	return nil
}
func (id identity) routes() []string {
	var names []string
	for country := range id.Countries {
		names = append(names, "@"+country)
	}
	sort.Strings(names)
	return names
}
func (id identity) config(route string) []byte {
	r, ok := id.Countries[strings.TrimPrefix(route, "@")]
	if !ok || !strings.HasPrefix(route, "@") {
		return nil
	}
	return id.serverConfig(r)
}
func (id identity) serverConfig(r relay) []byte {
	return fmt.Appendf(nil, "[Interface]\nAddress=%s\nPrivateKey=%s\n[Peer]\nPublicKey=%s\nEndpoint=%s:51820\nAllowedIPs=0.0.0.0/0\n", id.Address, id.Key, r.Pubkey, r.IP)
}
