package main

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Pass log (Admin page): the probe's last passes, and what each one found. log.jsonl says what a pass did (trigger,
// pages, requests, how it ended); the store says what was new in its capture: the fan posts it saw first and the
// artist likes and comments it detected. Nothing is re-read from the capture files and FANS is never contacted.

// PassPost is a fan post a pass saw first.
type PassPost struct {
	ID        string    `json:"id"`
	URL       string    `json:"url"`
	Author    string    `json:"author"`
	Artist    bool      `json:"artist,omitempty"` // written by an artist
	Body      string    `json:"body"`
	Images    int       `json:"images,omitempty"`
	Videos    int       `json:"videos,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

// PassEvent is an artist like or comment a pass detected.
type PassEvent struct {
	ID      string    `json:"id"`
	Kind    string    `json:"kind"` // like | comment
	Member  string    `json:"member"`
	Late    bool      `json:"late,omitempty"`
	URL     string    `json:"url"`
	Author  string    `json:"author"`
	Body    string    `json:"body"` // the fan post's text
	Comment string    `json:"comment,omitempty"`
	At      time.Time `json:"at"` // when the artist acted, as charted (Event.ActivityAt)
}

type PassLog struct {
	At         time.Time `json:"at"` // when the pass ended
	Trigger    string    `json:"trigger"`
	Type       string    `json:"type,omitempty"`
	Ms         int       `json:"ms"`
	Requests   int       `json:"requests"`
	Pages      int       `json:"pages"`
	Posts      int       `json:"posts"` // posts read, new or not
	Stop       string    `json:"stop,omitempty"`
	GapMinutes int       `json:"gapMinutes"` // capture gaps still open after it
	Note       string    `json:"note,omitempty"`
	Captured   bool      `json:"captured"`
	// Ready: the store has read this pass's capture (it scans every 30 s), so NewPosts and Events are complete.
	Ready    bool        `json:"ready"`
	NewPosts []PassPost  `json:"newPosts"` // newest first
	Events   []PassEvent `json:"events"`   // by time the artist acted, newest first
}

// logTail returns the last lines of log.jsonl, oldest first (entries are a few KB at most; the first may be cut).
func logTail(dataDir string, tail int64) []string {
	f, err := os.Open(filepath.Join(dataDir, "log.jsonl"))
	if err != nil {
		return nil
	}
	defer f.Close()
	if st, err := f.Stat(); err == nil && st.Size() > tail {
		f.Seek(st.Size()-tail, io.SeekStart)
	}
	b, _ := io.ReadAll(f)
	return strings.Split(strings.TrimSpace(string(b)), "\n")
}

// ReadPasses returns the last n passes in the log, newest first, with what each one found.
func ReadPasses(dataDir string, s *Store, n int) []PassLog {
	out := []PassLog{}
	lines := logTail(dataDir, 512<<10)
	byCapture := map[int64]int{} // capture time (ms) -> index in out
	s.mu.RLock()
	defer s.mu.RUnlock()
	for i := len(lines) - 1; i >= 0 && len(out) < n; i-- {
		var e map[string]any
		if json.Unmarshal([]byte(lines[i]), &e) != nil || str(e["kind"]) != "pass" {
			continue
		}
		at := tm(e["at"])
		if at == nil {
			continue
		}
		api, sweep, capt := obj(e["apiRequests"]), obj(e["sweep"]), obj(e["capture"])
		p := PassLog{
			At: *at, Trigger: env2(str(e["trigger"]), "schedule"), Type: str(e["type"]), Ms: num(e["ms"]),
			Requests: num(api["total"]), Pages: num(sweep["pages"]), Posts: num(capt["posts"]),
			Stop: str(sweep["stopReason"]), GapMinutes: num(sweep["gapMinutes"]),
			Note: env2(str(e["error"]), str(e["gotoError"])), NewPosts: []PassPost{}, Events: []PassEvent{},
		}
		if file := str(capt["file"]); file != "" {
			if ct, err := captureTime(file); err == nil {
				p.Captured, p.Ready = true, s.lastFile >= filepath.Base(file)
				byCapture[ct.UnixMilli()] = len(out)
			}
		}
		out = append(out, p)
	}
	for _, ps := range s.posts {
		i, ok := byCapture[ps.firstSeen.UnixMilli()]
		if !ok {
			continue
		}
		out[i].NewPosts = append(out[i].NewPosts, PassPost{
			ID: ps.id, URL: "https://app.fans/community/nmixx/fan/" + ps.slug, Author: ps.author,
			Artist: ps.feed.authorIsArtist, Body: ps.feed.body, Images: ps.feed.images, Videos: ps.feed.videos,
			CreatedAt: ps.createdAt,
		})
	}
	for _, ev := range s.events {
		i, ok := byCapture[ev.DetectedAt.UnixMilli()]
		if !ok {
			continue
		}
		body := ev.PostExcerpt
		if ps := s.posts[ev.PostID]; ps != nil {
			body = ps.feed.body
		}
		out[i].Events = append(out[i].Events, PassEvent{
			ID: ev.ID, Kind: ev.Kind, Member: ev.Member, Late: ev.Late, URL: ev.PostURL, Author: ev.PostAuthor,
			Body: body, Comment: ev.CommentBody, At: ev.ActivityAt(),
		})
	}
	for i := range out {
		np, ev := out[i].NewPosts, out[i].Events
		sort.Slice(np, func(a, b int) bool {
			if !np[a].CreatedAt.Equal(np[b].CreatedAt) {
				return np[a].CreatedAt.After(np[b].CreatedAt)
			}
			return np[a].ID > np[b].ID
		})
		sort.SliceStable(ev, func(a, b int) bool { return ev[a].At.After(ev[b].At) })
	}
	return out
}
