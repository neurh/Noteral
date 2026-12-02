package store

import (
	"strings"
	"testing"
)

func TestDatabaseMarkdownRelations(t *testing.T) {
	schema := `{"titleName":"Task","properties":[
		{"id":"p1","name":"Project","type":"relation"},
		{"id":"p2","name":"Hours","type":"rollup"},
		{"id":"p3","name":"Done","type":"button"}
	]}`
	rows := []PageMeta{{ID: "r1", Title: "Write spec", Data: `{"values":{"p1":["a","gone","b"]}}`}}
	titles := map[string]string{"a": "Website", "b": "  "}
	got := databaseMarkdown("Tasks", schema, rows, titles)
	if !strings.Contains(got, "| Task | Project |\n") {
		t.Fatalf("rollup and button columns should be left out:\n%s", got)
	}
	if !strings.Contains(got, "| Write spec | Website, Untitled |") {
		t.Fatalf("relation should print linked titles, skipping missing pages:\n%s", got)
	}
}
