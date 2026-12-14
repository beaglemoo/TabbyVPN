// TabbyVPN's per-user Windows installer. The build embeds the helper and
// binds it to exactly one extension ID. No elevated privileges are needed.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var extensionID string
var helper []byte
var notices []byte

const registration = `Software\Google\Chrome\NativeMessagingHosts\app.tabbyvpn.bridge`
const uninstall = `Software\Microsoft\Windows\CurrentVersion\Uninstall\TabbyVPN`

func message(body string, style uint32) int32 {
	title, _ := windows.UTF16PtrFromString("TabbyVPN")
	text, _ := windows.UTF16PtrFromString(body)
	answer, _ := windows.MessageBox(0, text, title, style)
	return answer
}
func writeFile(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "update-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	closed := tmp.Close()
	if err != nil {
		return err
	}
	if closed != nil {
		return closed
	}
	return os.Rename(tmp.Name(), path)
}

func setup(dir, id, hostKey, removeKey string, remove bool) error {
	if !regexp.MustCompile("^[a-p]{32}$").MatchString(id) || !filepath.IsAbs(dir) {
		return errors.New("Invalid installation settings.")
	}
	manifest := filepath.Join(dir, "bridge.json")
	exe := filepath.Join(dir, "tabby.exe")
	notice := filepath.Join(dir, "ThirdParty.txt")
	key, err := registry.OpenKey(registry.CURRENT_USER, hostKey, registry.QUERY_VALUE)
	if err == nil {
		existing, _, readErr := key.GetStringValue("")
		key.Close()
		if readErr != nil || !strings.EqualFold(existing, manifest) {
			return errors.New("A different TabbyVPN installation is registered.")
		}
	} else if !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	if remove {
		for _, file := range []string{exe, manifest, notice} {
			if e := os.Remove(file); e != nil && !os.IsNotExist(e) {
				return e
			}
		}
		for _, path := range []string{hostKey, removeKey} {
			if e := registry.DeleteKey(registry.CURRENT_USER, path); e != nil && !errors.Is(e, registry.ErrNotExist) {
				return e
			}
		}
		return nil
	}
	if len(helper) == 0 {
		return errors.New("Build the bundled installer first.")
	}
	if err = os.MkdirAll(filepath.Join(dir, "Routes"), 0700); err != nil {
		return err
	}
	data, err := json.Marshal(map[string]any{
		"name": "app.tabbyvpn.bridge", "description": "TabbyVPN Windows bridge",
		"path": exe, "type": "stdio", "allowed_origins": []string{"chrome-extension://" + id + "/"},
	})
	if err != nil {
		return err
	}
	if err = writeFile(exe, helper); err != nil {
		return fmt.Errorf("Close routed tabs and retry. %w", err)
	}
	if err = writeFile(notice, notices); err != nil {
		return err
	}
	if err = writeFile(manifest, data); err != nil {
		return err
	}
	key, _, err = registry.CreateKey(registry.CURRENT_USER, hostKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	if err = key.SetStringValue("", manifest); err != nil {
		return err
	}
	apps, _, err := registry.CreateKey(registry.CURRENT_USER, removeKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer apps.Close()
	if err = apps.SetStringValue("DisplayName", "TabbyVPN Windows helper"); err != nil {
		return err
	}
	src, err := os.Executable()
	if err != nil {
		return err
	}
	installer := filepath.Join(dir, "TabbyVPN-Setup.exe")
	if !strings.EqualFold(src, installer) {
		payload, e := os.ReadFile(src)
		if e != nil {
			return e
		}
		if e = writeFile(installer, payload); e != nil {
			return e
		}
	}
	return apps.SetStringValue("UninstallString", "\""+installer+"\" --uninstall")
}

func main() {
	quiet := len(os.Args) == 2 && os.Args[1] == "--quiet"
	remove := len(os.Args) == 2 && os.Args[1] == "--uninstall"
	prompt := "Install or update TabbyVPN Companion for your Windows account? Your open TabbyVPN setup tab will detect it automatically."
	if remove {
		prompt = "Remove the helper? Your encrypted device, profiles and installer will be kept for reinstall."
	}
	if !quiet && message(prompt, windows.MB_OKCANCEL|windows.MB_ICONINFORMATION) != 1 {
		return
	}
	dir := filepath.Join(os.Getenv("LOCALAPPDATA"), "TabbyVPN")
	if err := setup(dir, extensionID, registration, uninstall, remove); err != nil {
		if !quiet {
			message(err.Error(), windows.MB_ICONERROR)
		}
		os.Exit(1)
	}
	if !remove && !quiet {
		message("Installed. Return to the TabbyVPN tab in Chrome to continue.", windows.MB_ICONINFORMATION)
	}
}
