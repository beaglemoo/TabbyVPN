//go:build bundled

package main

import _ "embed"

//go:embed tabby.exe
var binary []byte

//go:embed notices.txt
var licenses []byte

func init() { helper = binary; notices = licenses }
