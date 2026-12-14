package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLiveExit(t *testing.T) {
	country := os.Getenv("TABBY_TEST_EXIT")
	if country == "" {
		t.Skip()
	}
	id, err := loadDevice(filepath.Join(os.Getenv("LOCALAPPDATA"), "TabbyVPN", "mullvad.dat"))
	if err != nil {
		t.Fatal(err)
	}
	if country == "all" {
		for _, name := range id.routes() {
			t.Run(name[1:], func(t *testing.T) { checkLive(t, id, name[1:]) })
		}
		return
	}
	checkLive(t, id, country)
}
func checkLive(t *testing.T, id identity, country string) {
	r, ok := id.Countries[country]
	if !ok {
		t.Fatal("unknown country")
	}
	configs := [][]byte{id.serverConfig(r)}
	for _, backup := range r.Backup {
		configs = append(configs, id.serverConfig(backup))
	}
	route, problem := id.connect(configs, country)
	if route == nil {
		t.Fatal(problem)
	}
	defer route.close()
	t.Log(route.location, route.endpoint, route.entry)
	if os.Getenv("TEST_BROWSER") != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		args := flags(t.TempDir(), route.proxy, route.endpoint)
		out, err := exec.CommandContext(ctx, browser(), append([]string{"--headless", "--dump-dom"}, args...)...).Output()
		doc := strings.ReplaceAll(string(out), " ", "")
		if err != nil || !strings.Contains(doc, `"mullvad_exit_ip":true`) || !strings.Contains(doc, `"country":"`+strings.ReplaceAll(country, " ", "")+`"`) {
			t.Fatal("browser exit check failed", err)
		}
		t.Log("Browser exit matched")
	}
}

func TestCountry(t *testing.T) {
	if !countryMatches("UK", "United Kingdom") || !countryMatches("USA", "United States") || countryMatches("Romania", "UK") || countryMatches("Romania", "") {
		t.Fatal("country mismatch")
	}
}

func TestInternalSocksOnly(t *testing.T) {
	if exitAddress([]string{"127.0.0.1", "::1", "10.125.0.1", "192.0.2.2"}) != "" || exitAddress([]string{"10.124.2.9"}) != "10.124.2.9:1080" {
		t.Fatal("invalid multihop address filtering")
	}
}
