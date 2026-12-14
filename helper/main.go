package main

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/windows/registry"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

type request struct {
	Action, Account string
	Route, URL      string
	Test            bool
}

var companionVersion = "dev"

type response struct {
	Companion   string   `json:"companion,omitempty"`
	DeviceCount int      `json:"deviceCount,omitempty"`
	Valid       bool     `json:"valid,omitempty"`
	Device      string   `json:"device,omitempty"`
	Routes      []string `json:"routes,omitempty"`
	Error       string   `json:"error,omitempty"`
	Port        int      `json:"port,omitempty"`
	Endpoint    string   `json:"endpoint,omitempty"`
	Location    string   `json:"location,omitempty"`
}

func send(r response) {
	r.Companion = companionVersion
	data, _ := json.Marshal(r)
	binary.Write(os.Stdout, binary.LittleEndian, uint32(len(data)))
	os.Stdout.Write(data)
}
func fail(s string) { send(response{Error: s}) }

var namePattern = regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,90}$")

func parse(data string) ([]netip.Addr, string, error) {
	bad := fmt.Errorf("invalid WireGuard configuration")
	values := map[string]string{}
	section := ""
	for _, line := range strings.Split(strings.TrimPrefix(data, "\ufeff"), "\n") {

		line, _, _ = strings.Cut(line, "#")
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "[") {
			if !(section == "" && line == "[Interface]" || section == "[Interface]" && line == "[Peer]") {
				return nil, "", bad
			}
			section = line
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		k = section + strings.TrimSpace(k)
		if !ok || values[k] != "" {
			return nil, "", bad
		}
		switch k {
		case "[Interface]Address", "[Interface]PrivateKey", "[Interface]DNS", "[Interface]MTU", "[Peer]PublicKey", "[Peer]Endpoint", "[Peer]AllowedIPs", "[Peer]PersistentKeepalive":
			values[k] = strings.TrimSpace(v)
		default:
			return nil, "", bad
		}
	}
	var addresses []netip.Addr
	for _, a := range strings.Split(values["[Interface]Address"], ",") {
		p, e := netip.ParsePrefix(strings.TrimSpace(a))
		if e != nil {
			return nil, "", bad
		}
		if p.Addr().Is4() {
			addresses = append(addresses, p.Addr())
		}
	}
	endpoint, e := netip.ParseAddrPort(values["[Peer]Endpoint"])
	private, e1 := base64.StdEncoding.DecodeString(values["[Interface]PrivateKey"])
	public, e2 := base64.StdEncoding.DecodeString(values["[Peer]PublicKey"])
	if len(addresses) != 1 || e != nil || endpoint.Port() == 0 || endpoint.Addr().Zone() != "" || e1 != nil || e2 != nil || len(private) != 32 || len(public) != 32 || !strings.Contains(values["[Peer]AllowedIPs"], "0.0.0.0/0") {
		return nil, "", bad
	}
	// The userspace interface can only reach Mullvad's internal SOCKS service.
	return addresses, fmt.Sprintf("private_key=%x\npublic_key=%x\nendpoint=%s\nallowed_ip=10.64.0.1/32\n", private, public, endpoint), nil

}

func serve(listener net.Listener, stack *netstack.Net, target string) {
	for {
		local, err := listener.Accept()
		if err != nil {
			return
		}
		go func() {
			defer local.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
			defer cancel()
			remote, err := stack.DialContext(ctx, "tcp4", target)
			if err != nil {
				return
			}
			defer remote.Close()
			go func() { io.Copy(remote, local); remote.Close() }()
			io.Copy(local, remote)
		}()
	}
}

const standardCheck = "https://am.i.mullvad.net/json"
const ipv6Check = "https://ipv6.am.i.mullvad.net/json"

func (route *tunnel) verify(ctx context.Context, country string) bool {
	first, second := standardCheck, ipv6Check
	if route.endpoint == ipv6Check {
		first, second = second, first
	}
	// A route may only be able to reach one address family. Start the
	// alternate check promptly without interrupting a slow primary check.
	attempt, cancel := context.WithTimeout(ctx, 7*time.Second)
	defer cancel()
	type result struct{ location, endpoint string }
	results := make(chan result, 2)
	for i, endpoint := range []string{first, second} {
		go func() {
			if i == 1 {
				select {
				case <-attempt.Done():
					return
				case <-time.After(900 * time.Millisecond):
				}
			}
			results <- result{verify(attempt, route.proxy, country, endpoint), endpoint}
		}()
	}
	for range 2 {
		select {
		case <-attempt.Done():
			return false
		case r := <-results:
			if r.location == "" {
				continue
			}
			route.location, route.endpoint = r.location, r.endpoint
			return true
		}
	}
	return false
}

func verify(ctx context.Context, proxy, country, endpoint string) string {
	u, _ := url.Parse(proxy)
	t := &http.Transport{Proxy: http.ProxyURL(u)}
	defer t.CloseIdleConnections()
	client := http.Client{Transport: t, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, _ := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	res, err := client.Do(req)
	if err != nil {
		return ""
	}
	defer res.Body.Close()
	var check struct {
		Exit    bool `json:"mullvad_exit_ip"`
		City    string
		Country string
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 16384)).Decode(&check) != nil || !check.Exit || !countryMatches(country, check.Country) {
		return ""
	}
	return strings.Trim(strings.Join([]string{check.City, check.Country, "Mullvad"}, ", "), ", ")
}

func readRequest() (request, bool) {
	var n uint32
	if binary.Read(os.Stdin, binary.LittleEndian, &n) != nil || n > 65536 {
		return request{}, false
	}
	data := make([]byte, n)
	var req request
	if _, e := io.ReadFull(os.Stdin, data); e != nil || json.Unmarshal(data, &req) != nil {
		return request{}, false
	}
	return req, true
}

// PAC's DIRECT cannot delegate to an existing Windows proxy chain.
// Refuse to bypass explicit per-user proxies during a routing session.
func explicitProxy() bool {
	key, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Internet Settings`, registry.QUERY_VALUE)
	if err != nil {
		return !os.IsNotExist(err)
	}
	defer key.Close()
	enabled, _, _ := key.GetIntegerValue("ProxyEnable")
	script, _, _ := key.GetStringValue("AutoConfigURL")
	return enabled != 0 || strings.TrimSpace(script) != ""
}
func main() {
	req, ok := readRequest()
	if !ok {
		return
	}
	folder := filepath.Join(os.Getenv("LOCALAPPDATA"), "TabbyVPN", "Routes")
	deviceFile := filepath.Join(filepath.Dir(folder), "mullvad.dat")
	if req.Action == "link" {
		if err := link(deviceFile, req.Account); err != nil {
			fail(err.Error())
			return
		}
	}
	id, readErr := loadDevice(deviceFile)
	if req.Action == "validate" {
		if readErr != nil {
			fail("Cannot read the saved device.")
			return
		}
		count, err := id.validate(req.Account)
		if err != nil {
			fail(err.Error())
			return
		}
		send(response{Valid: true, Device: id.Name, DeviceCount: count})
		return
	}
	if req.Action == "forget" {
		if os.Remove(deviceFile) != nil {
			fail("Could not remove the local device.")
			return
		}
		send(response{})
		return
	}
	if readErr != nil && !os.IsNotExist(readErr) && (req.Action != "" || strings.HasPrefix(req.Route, "@")) {
		fail("Windows could not unlock the saved device.")
		return
	}
	if req.Action == "refresh" && id.Name != "" {
		exits, err := countries()
		if err != nil {
			fail(err.Error())
			return
		}
		id.Countries = exits
		if saveDevice(deviceFile, id) != nil {
			fail("Could not update locations.")
			return
		}
	}
	entries, _ := os.ReadDir(folder)
	names := id.routes()
	path := ""
	for _, entry := range entries {
		name := strings.TrimSuffix(entry.Name(), ".conf")
		if entry.Type().IsRegular() && name != entry.Name() && namePattern.MatchString(name) {
			names = append(names, name)
			if name == req.Route {
				path = filepath.Join(folder, entry.Name())
			}
		}
	}
	if req.URL != "" {
		fail("Update the TabbyVPN extension before opening a tab.")
		return
	}
	if req.Action != "proxy" && !req.Test {
		send(response{Routes: names, Device: id.Name})
		return
	}
	if req.Action == "proxy" && explicitProxy() {
		fail("An existing Windows proxy is configured. TabbyVPN cannot preserve it for other sites.")
		return
	}
	raw := id.config(req.Route)
	if path == "" && raw == nil {
		fail("Select an available Mullvad exit.")
		return
	}
	var err error
	if path != "" {
		raw, err = os.ReadFile(path)
	}

	if err != nil {
		fail("Could not read the route file.")
		return
	}
	country := ""
	configs := [][]byte{raw}
	if path == "" {
		country = strings.TrimPrefix(req.Route, "@")
		for _, r := range id.Countries[country].Backup {
			if r.Country == country {
				configs = append(configs, id.serverConfig(r))
			}
		}
	}
	route, problem := id.connect(configs, country)
	if route == nil {
		fail(problem)
		return
	}
	defer route.close()
	if req.Test {
		send(response{Location: route.location})
		return
	}
	servePort(req.Route, country, route, readRequest, send)
}

// Chrome owns the tabs. Keep only the verified SOCKS listener alive until
// Chrome closes its native messaging port. No browsing URLs cross this pipe.
func servePort(name, country string, route *tunnel, read func() (request, bool), reply func(response)) {
	addr, err := url.Parse(route.proxy)
	if err != nil || addr.Scheme != "socks5" || addr.Hostname() != "127.0.0.1" {
		reply(response{Error: "Invalid local proxy."})
		return
	}
	port, e := strconv.Atoi(addr.Port())
	if e != nil || port < 1024 || port > 65535 {
		reply(response{Error: "Invalid proxy port."})
		return
	}
	for {
		reply(response{Port: port, Location: route.location, Endpoint: route.endpoint})
		next, ok := read()
		if !ok {
			return
		}
		if next.Action != "proxy" || next.Route != name || next.URL != "" {
			reply(response{Error: "Invalid session request."})
			return
		}
		if !route.verify(context.Background(), country) {
			reply(response{Error: "Exit verification failed. Reconnect this site."})
			return
		}
	}
}
