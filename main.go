package main

import (
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

//go:embed web/*
var webFS embed.FS

// NoteItem stores a saved dictation session.
type NoteItem struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Content   string `json:"content"`
	Language  string `json:"language"`
	WordCount int    `json:"wordCount"`
	UpdatedAt string `json:"updatedAt"`
}

// AppSettings stores user custom word replacements & preferences.
type AppSettings struct {
	AutoPunctuate bool              `json:"autoPunctuate"`
	Language      string            `json:"language"`
	Replacements  map[string]string `json:"replacements"`
}

type Store struct {
	mu       sync.RWMutex
	filePath string
	Notes    []NoteItem  `json:"notes"`
	Settings AppSettings `json:"settings"`
}

func NewStore(dataDir string) *Store {
	_ = os.MkdirAll(dataDir, 0o755)
	s := &Store{
		filePath: filepath.Join(dataDir, "voxpulse_data.json"),
		Notes:    []NoteItem{},
		Settings: AppSettings{
			AutoPunctuate: true,
			Language:      "en-US",
			Replacements: map[string]string{
				"github":     "GitHub",
				"get up":     "GitHub",
				"digit up":   "GitHub",
				"javascript": "JavaScript",
				"typescript": "TypeScript",
				"nextjs":     "Next.js",
				"nodejs":     "Node.js",
			},
		},
	}
	s.load()
	return s
}

func (s *Store) load() {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := os.ReadFile(s.filePath)
	if err != nil {
		return
	}
	var loaded struct {
		Notes    []NoteItem  `json:"notes"`
		Settings AppSettings `json:"settings"`
	}
	if json.Unmarshal(raw, &loaded) == nil {
		if loaded.Notes != nil {
			s.Notes = loaded.Notes
		}
		if loaded.Settings.Language != "" {
			s.Settings = loaded.Settings
		}
	}
}

func (s *Store) saveLocked() error {
	payload := struct {
		Notes    []NoteItem  `json:"notes"`
		Settings AppSettings `json:"settings"`
	}{
		Notes:    s.Notes,
		Settings: s.Settings,
	}
	b, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.filePath, b, 0o644)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func NewServerMux(store *Store) http.Handler {
	mux := http.NewServeMux()

	subWeb, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatal(err)
	}
	fileServer := http.FileServer(http.FS(subWeb))

	mux.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"app":     "VoxPulse",
			"version": "1.0.0",
			"os":      runtime.GOOS,
			"arch":    runtime.GOARCH,
		})
	})

	mux.HandleFunc("/api/notes", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			store.mu.RLock()
			notes := append([]NoteItem(nil), store.Notes...)
			store.mu.RUnlock()
			writeJSON(w, http.StatusOK, map[string]any{"notes": notes})
		case http.MethodPost:
			var item NoteItem
			if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			if item.ID == "" {
				item.ID = fmt.Sprintf("note-%d", time.Now().UnixMilli())
			}
			if item.Title == "" {
				item.Title = "Voice Session " + time.Now().Format("15:04")
			}
			item.UpdatedAt = time.Now().Format(time.RFC3339)

			store.mu.Lock()
			updated := false
			for i := range store.Notes {
				if store.Notes[i].ID == item.ID {
					store.Notes[i] = item
					updated = true
					break
				}
			}
			if !updated {
				store.Notes = append([]NoteItem{item}, store.Notes...)
			}
			err := store.saveLocked()
			store.mu.Unlock()
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "note": item})
		case http.MethodDelete:
			id := r.URL.Query().Get("id")
			store.mu.Lock()
			filtered := make([]NoteItem, 0, len(store.Notes))
			for _, n := range store.Notes {
				if n.ID != id {
					filtered = append(filtered, n)
				}
			}
			store.Notes = filtered
			_ = store.saveLocked()
			store.mu.Unlock()
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		default:
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		}
	})

	mux.HandleFunc("/api/settings", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			store.mu.RLock()
			cfg := store.Settings
			store.mu.RUnlock()
			writeJSON(w, http.StatusOK, cfg)
		case http.MethodPost:
			var cfg AppSettings
			if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			store.mu.Lock()
			store.Settings = cfg
			_ = store.saveLocked()
			store.mu.Unlock()
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "settings": cfg})
		default:
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		}
	})

	mux.Handle("/", fileServer)
	return mux
}

func main() {
	port := flag.Int("port", 4747, "HTTP port")
	noBrowser := flag.Bool("no-browser", false, "Do not auto-open browser")
	flag.Parse()

	exeDir, err := os.Getwd()
	if err != nil {
		exeDir = "."
	}
	store := NewStore(filepath.Join(exeDir, "data"))
	handler := NewServerMux(store)

	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("Failed to listen on %s: %v", addr, err)
	}
	url := fmt.Sprintf("http://%s", addr)
	log.Printf("VoxPulse v1.0.0 (%s/%s) running at %s", runtime.GOOS, runtime.GOARCH, url)

	if !*noBrowser {
		openBrowser(url)
	}
	log.Fatal(http.Serve(ln, handler))
}
