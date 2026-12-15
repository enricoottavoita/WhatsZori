package assets

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"testing"
	"testing/fstest"
)

func gz(s string) []byte {
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	w.Write([]byte(s))
	w.Close()
	return b.Bytes()
}

func TestGunzipped(t *testing.T) {
	fsys := Gunzipped(fstest.MapFS{
		"index.html":       {Data: []byte("<html>")},
		"assets/app.js.gz": {Data: gz("console.log(1)")},
	})
	b, err := fs.ReadFile(fsys, "assets/app.js")
	if err != nil || string(b) != "console.log(1)" {
		t.Fatalf("%q %v", b, err)
	}
	f, _ := fsys.Open("assets/app.js")
	st, _ := f.Stat()
	if st.Name() != "app.js" || st.Size() != 14 {
		t.Errorf("stat %s %d", st.Name(), st.Size())
	}
	// seekable, as the asset server wants
	rs := f.(io.ReadSeeker)
	rs.Seek(8, io.SeekStart)
	rest, _ := io.ReadAll(rs)
	if string(rest) != "log(1)" {
		t.Errorf("after seek %q", rest)
	}
	if b, _ := fs.ReadFile(fsys, "index.html"); string(b) != "<html>" {
		t.Error("plain files pass through")
	}
	if _, err := fsys.Open("missing.js"); err == nil {
		t.Error("missing file opened")
	}
}
