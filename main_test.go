package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHealthAndStaticAssets(t *testing.T) {
	store := NewStore(t.TempDir())
	srv := httptest.NewServer(NewServerMux(store))
	defer srv.Close()

	for _, p := range []string{"/api/health", "/", "/app.js", "/styles.css", "/logo.svg", "/manifest.webmanifest", "/robots.txt"} {
		res, err := http.Get(srv.URL + p)
		if err != nil {
			t.Fatalf("GET %s failed: %v", p, err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET %s expected 200, got %d", p, res.StatusCode)
		}
	}
}

func TestNotesAndSettingsCRUD(t *testing.T) {
	store := NewStore(t.TempDir())
	srv := httptest.NewServer(NewServerMux(store))
	defer srv.Close()

	noteBody := []byte(`{"id":"n1","title":"Fast Speech Test","content":"Hello VoxPulse","language":"en-US","wordCount":2}`)
	res, err := http.Post(srv.URL+"/api/notes", "application/json", bytes.NewReader(noteBody))
	if err != nil || res.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/notes failed: %v", err)
	}
	res.Body.Close()

	getRes, err := http.Get(srv.URL + "/api/notes")
	if err != nil {
		t.Fatalf("GET /api/notes failed: %v", err)
	}
	defer getRes.Body.Close()
	var out struct {
		Notes []NoteItem `json:"notes"`
	}
	if err := json.NewDecoder(getRes.Body).Decode(&out); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if len(out.Notes) != 1 || out.Notes[0].Content != "Hello VoxPulse" {
		t.Fatalf("unexpected notes response: %+v", out.Notes)
	}

	delReq, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/notes?id=n1", nil)
	delRes, err := http.DefaultClient.Do(delReq)
	if err != nil || delRes.StatusCode != http.StatusOK {
		t.Fatalf("DELETE /api/notes failed: %v", err)
	}
	delRes.Body.Close()
}
