package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Each pass lists only what it saw first: its new posts, and the likes and comments it detected.
func TestReadPassesSplitsFindingsByPass(t *testing.T) {
	dir := t.TempDir()
	caps := filepath.Join(dir, "captures")
	os.Mkdir(caps, 0o755)
	f1, f2 := "2026-11-10T00-05-00-123Z-light.json", "2026-11-10T00-15-00-456Z-light.json"
	os.WriteFile(filepath.Join(caps, f1), capture(t, tPost{id: "1", created: "2026-11-10T00:00:00Z"}), 0o644)
	os.WriteFile(filepath.Join(caps, f2), capture(t,
		tPost{id: "3", created: "2026-11-10T00:12:00Z"},
		tPost{id: "2", created: "2026-11-10T00:10:00Z", likes: []string{"BAE"}},
		tPost{id: "1", created: "2026-11-10T00:00:00Z", likes: []string{"LILY"}, comment: &[2]string{"HAEWON", "2026-11-10T00:14:00Z"}}), 0o644)
	log := []string{
		fmt.Sprintf(`{"at":"2026-11-10T00:05:01Z","kind":"pass","type":"light","trigger":"schedule","ms":2100,"sweep":{"pages":1,"stopReason":"depth reached"},"capture":{"file":%q,"posts":1},"apiRequests":{"total":1}}`, f1),
		`{"at":"2026-11-10T00:10:00Z","kind":"skip","reason":"random skip"}`,
		fmt.Sprintf(`{"at":"2026-11-10T00:15:01Z","kind":"pass","type":"light","trigger":"trans-am","sweep":{"pages":1,"gapMinutes":7},"capture":{"file":%q,"posts":3},"apiRequests":{"total":1}}`, f2),
		`{"at":"2026-11-10T00:20:00Z","kind":"pass","type":"none","error":"no token","apiRequests":{"total":0}}`,
		`{"at":"2026-11-10T00:25:00Z","kind":"pass","type":"light","capture":{"file":"2026-11-10T00-24-59-000Z-light.json","posts":50},"apiRequests":{"total":1}}`,
	}
	os.WriteFile(filepath.Join(dir, "log.jsonl"), []byte(strings.Join(log, "\n")+"\n"), 0o644)
	s := NewStore()
	if _, err := s.IngestDir(caps); err != nil {
		t.Fatal(err)
	}

	p := ReadPasses(dir, s, 10)
	if len(p) != 4 {
		t.Fatalf("want 4 passes (the skip left out), got %d", len(p))
	}
	if !p[0].Captured || p[0].Ready || p[0].Trigger != "schedule" {
		t.Fatalf("its capture isn't read yet: %+v", p[0])
	}
	if p[1].Captured || p[1].Note != "no token" {
		t.Fatalf("failed pass: %+v", p[1])
	}
	second := p[2]
	if !second.Ready || second.Trigger != "trans-am" || second.GapMinutes != 7 || second.Posts != 3 {
		t.Fatalf("second: %+v", second)
	}
	if len(second.NewPosts) != 2 || second.NewPosts[0].ID != "3" || second.NewPosts[1].ID != "2" {
		t.Fatalf("second's new posts: %+v", second.NewPosts)
	}
	if len(second.Events) != 3 || second.Events[0].Kind != "comment" || second.Events[0].Member != "HAEWON" || second.Events[0].Comment != "hi" {
		t.Fatalf("second's events: %+v", second.Events)
	}
	if e := second.Events[1]; e.Member != "BAE" || e.Late {
		t.Fatalf("BAE's like was on a post seen for the first time: %+v", e)
	}
	if e := second.Events[2]; e.Member != "LILY" || !e.Late {
		t.Fatalf("LILY's like is late: %+v", e)
	}
	first := p[3]
	if len(first.NewPosts) != 1 || len(first.Events) != 0 || first.Ms != 2100 || first.Stop != "depth reached" {
		t.Fatalf("first: %+v", first)
	}

	if got := ReadPasses(dir, s, 2); len(got) != 2 || !got[0].At.Equal(p[0].At) {
		t.Fatalf("limit: %d", len(got))
	}
	if got := ReadPasses(t.TempDir(), s, 10); got == nil || len(got) != 0 {
		t.Fatalf("no log: %v", got)
	}
}
