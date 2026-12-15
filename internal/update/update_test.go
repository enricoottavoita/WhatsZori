package update

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestCompare(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want int
	}{
		{"1.0.0", "0.9.9", 1}, {"0.2.1", "0.2.1", 0}, {"v1.10.0", "1.9.0", 1}, {"1.0", "1.0.1", -1},
		{"1.0.0-beta.1", "1.0.0", -1}, {"1.0.0", "1.0.0-rc.1", 1}, {"1.0.0-beta.2", "1.0.0-beta.1", 1},
	} {
		if got := Compare(c.a, c.b); got != c.want {
			t.Errorf("Compare(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func server(t *testing.T, exe []byte, sum string) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/latest", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(release{Tag: "v1.0.0", Body: "notes", URL: "https://example.test/r", Assets: []asset{
			{Name: "WhatsZori-1.0.0-windows-x64.exe", URL: srv.URL + "/exe", Size: int64(len(exe))},
			{Name: "SHA256SUMS.txt", URL: srv.URL + "/sums"},
		}})
	})
	mux.HandleFunc("/exe", func(w http.ResponseWriter, r *http.Request) { w.Write(exe) })
	mux.HandleFunc("/sums", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "%s  WhatsZori-1.0.0-windows-x64.zip\n%s  WhatsZori-1.0.0-windows-x64.exe\n", sum, sum)
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestCheckAndInstall(t *testing.T) {
	newExe := []byte("the new program")
	h := sha256.Sum256(newExe)
	srv := server(t, newExe, hex.EncodeToString(h[:]))
	dir := t.TempDir()
	exe := filepath.Join(dir, "WhatsZori.exe")
	os.WriteFile(exe, []byte("the old program"), 0o755)
	u := &Updater{Current: "0.2.1", API: srv.URL + "/latest", GOOS: "windows", Exe: func() (string, error) { return exe, nil }}

	info, err := u.Check(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !info.Available || info.Latest != "1.0.0" || !info.CanInstall || info.Size != int64(len(newExe)) {
		t.Fatalf("check: %+v", info)
	}
	var last int64
	if _, err := u.Install(context.Background(), func(done, total int64) { last = done }); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(exe); string(b) != "the new program" || last != int64(len(newExe)) {
		t.Fatalf("installed %q, progress %d", b, last)
	}
	if b, _ := os.ReadFile(exe + ".old"); string(b) != "the old program" {
		t.Fatal("old program not kept aside")
	}

	// up to date now
	u.Current = "1.0.0"
	if info, _ := u.Check(context.Background()); info.Available {
		t.Fatal("offered the same version")
	}
}

func TestInstallRefusesABadChecksum(t *testing.T) {
	srv := server(t, []byte("tampered"), "0000000000000000000000000000000000000000000000000000000000000000")
	dir := t.TempDir()
	exe := filepath.Join(dir, "WhatsZori.exe")
	os.WriteFile(exe, []byte("the old program"), 0o755)
	u := &Updater{Current: "0.2.1", API: srv.URL + "/latest", GOOS: "windows", Exe: func() (string, error) { return exe, nil }}
	if _, err := u.Install(context.Background(), nil); err == nil {
		t.Fatal("installed a file that doesn't match its checksum")
	}
	if b, _ := os.ReadFile(exe); string(b) != "the old program" {
		t.Fatal("the program was changed anyway")
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("left files behind: %d", len(entries))
	}
}

// macZip is a release zip like `ditto -c -k --keepParent WhatsZori.app` makes, holding program.
func macZip(t *testing.T, program string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name string, mode os.FileMode, body string) {
		h := &zip.FileHeader{Name: name, Method: zip.Deflate}
		h.SetMode(mode)
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	add("WhatsZori.app/", os.ModeDir|0o755, "")
	add("WhatsZori.app/Contents/Info.plist", 0o644, "plist")
	add("WhatsZori.app/Contents/MacOS/WhatsZori", 0o755, program)
	add("WhatsZori.app/Contents/Resources/current", os.ModeSymlink|0o777, "../Info.plist")
	add("__MACOSX/WhatsZori.app/._Info.plist", 0o644, "junk")
	add("WhatsZori.app/../../escaped", 0o644, "nope")
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestInstallSwapsTheMacApp(t *testing.T) {
	// the bundle holds a symlink, and Windows needs admin rights to make one
	if runtime.GOOS == "windows" {
		t.Skip("symlinks need admin rights on Windows")
	}
	body := macZip(t, "the new program")
	h := sha256.Sum256(body)
	sum := hex.EncodeToString(h[:])
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/latest", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(release{Tag: "v1.0.0", Assets: []asset{
			{Name: "WhatsZori-1.0.0-macos-universal.zip", URL: srv.URL + "/zip", Size: int64(len(body))},
			{Name: "SHA256SUMS.txt", URL: srv.URL + "/sums"},
		}})
	})
	mux.HandleFunc("/zip", func(w http.ResponseWriter, r *http.Request) { w.Write(body) })
	mux.HandleFunc("/sums", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "%s  WhatsZori-1.0.0-macos-universal.zip\n", sum)
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	// resolved, as the updater resolves the running program's path
	apps, _ := filepath.EvalSymlinks(t.TempDir())
	// renamed by the user; the update keeps the name
	app := filepath.Join(apps, "My WhatsZori.app")
	exe := filepath.Join(app, "Contents", "MacOS", "WhatsZori")
	os.MkdirAll(filepath.Dir(exe), 0o755)
	os.WriteFile(exe, []byte("the old program"), 0o755)
	u := &Updater{Current: "0.2.1", API: srv.URL + "/latest", GOOS: "darwin", Exe: func() (string, error) { return exe, nil }}

	info, err := u.Check(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !info.Available || !info.CanInstall {
		t.Fatalf("check: %+v", info)
	}
	got, err := u.Install(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if got != exe {
		t.Fatalf("restart into %q, want %q", got, exe)
	}
	if b, _ := os.ReadFile(exe); string(b) != "the new program" {
		t.Fatalf("installed %q", b)
	}
	if st, _ := os.Stat(exe); st.Mode().Perm()&0o100 == 0 {
		t.Fatal("the new program isn't executable")
	}
	if to, _ := os.Readlink(filepath.Join(app, "Contents", "Resources", "current")); to != "../Info.plist" {
		t.Fatalf("link %q", to)
	}
	if b, _ := os.ReadFile(filepath.Join(app+".old", "Contents", "MacOS", "WhatsZori")); string(b) != "the old program" {
		t.Fatal("old app not kept aside")
	}
	entries, _ := os.ReadDir(apps)
	if len(entries) != 2 {
		t.Fatalf("expected the app and the old app, found %d entries", len(entries))
	}
	if _, err := os.Stat(filepath.Join(apps, "..", "escaped")); err == nil {
		t.Fatal("wrote outside the folder")
	}
}

func TestMacUpdateNeedsTheBundle(t *testing.T) {
	exe := filepath.Join(t.TempDir(), "WhatsZori")
	os.WriteFile(exe, nil, 0o755)
	u := &Updater{GOOS: "darwin", Exe: func() (string, error) { return exe, nil }}
	if u.canReplace() {
		t.Fatal("offered to update a bare binary on macOS")
	}
}
