package main

import "testing"

func TestServePort(t *testing.T) {
	route := &tunnel{proxy: "socks5://127.0.0.1:44001", location: "Verified", endpoint: standardCheck}
	var replies []response
	reply := func(r response) { replies = append(replies, r) }
	servePort("test", "", route, func() (request, bool) { return request{}, false }, reply)
	if len(replies) != 1 || replies[0].Port != 44001 || replies[0].Endpoint != standardCheck {
		t.Fatal("wrong proxy response")
	}
	for _, bad := range []string{"socks5://localhost:5000", "socks5://127.0.0.1:80", "http://127.0.0.1:8888", "socks5://example.com:5001"} {
		route.proxy = bad
		servePort("test", "", route, nil, reply)
		if replies[len(replies)-1].Error == "" {
			t.Fatal("accepted", bad)
		}
	}
}
