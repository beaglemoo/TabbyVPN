package main

import (
	"fmt"
	"golang.org/x/sys/windows/registry"
	"os"
	"path/filepath"
	"testing"
)

func TestInstallUpdateRemove(t *testing.T) {
	dir := t.TempDir()
	key := fmt.Sprintf("Software\\TabbyVPNTest-%d", os.Getpid())
	apps := key + "-apps"
	defer registry.DeleteKey(registry.CURRENT_USER, key)
	defer registry.DeleteKey(registry.CURRENT_USER, apps)
	id := "abcdefghijklmnopabcdefghijklmnop"
	helper = []byte("test helper")
	if setup(dir, "bad", key, apps, false) == nil {
		t.Fatal("accepted bad ID")
	}
	if e := setup(dir, id, key, apps, false); e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(dir, "mullvad.dat")
	if err := os.WriteFile(file, []byte("preserve"), 0600); err != nil {
		t.Fatal(err)
	}
	if setup(t.TempDir(), id, key, apps, false) == nil {
		t.Fatal("replaced unrelated registration")
	}
	helper = []byte("updated")
	if e := setup(dir, id, key, apps, false); e != nil {
		t.Fatal(e)
	}
	content, e := os.ReadFile(filepath.Join(dir, "tabby.exe"))
	if e != nil || string(content) != "updated" {
		t.Fatal("update failed")
	}
	if e := setup(dir, id, key, apps, true); e != nil {
		t.Fatal(e)
	}
	if _, e = os.Stat(filepath.Join(dir, "tabby.exe")); !os.IsNotExist(e) {
		t.Fatal("helper not removed")
	}
	if _, e = os.Stat(file); e != nil {
		t.Fatal("device lost")
	}
}
