package blocknote

import (
	"strings"
	"testing"
)

const sampleCanvas = `{"type":"canvas","version":1,"nodes":[
 {"id":"b","type":"text","x":400,"y":0,"width":200,"height":80,"text":"# Plan\n- ship it #launch\nsee [Roadmap](noteral://page/pg_road)"},
 {"id":"a","type":"note","x":0,"y":0,"width":200,"height":80,"text":"First idea"},
 {"id":"c","type":"page","x":0,"y":300,"width":240,"height":120,"pageId":"pg_other"},
 {"id":"d","type":"image","x":0,"y":500,"width":240,"height":120,"url":"assets/pic.png","name":"pic.png"},
 {"id":"e","type":"link","x":0,"y":700,"width":240,"height":120,"url":"https://example.com","title":"Example"},
 {"id":"f","type":"group","x":-40,"y":-60,"width":800,"height":400,"label":"Sprint"},
 {"id":"g","type":"draw","x":0,"y":900,"width":40,"height":40,"points":[[0,0],[40,40]]}
],"edges":[{"id":"e1","fromNode":"a","toNode":"b","label":"leads to"}]}`

func TestCanvasAnalyze(t *testing.T) {
	a, err := Analyze(sampleCanvas)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Sprint", "First idea", "Plan", "ship it #launch", "Example", "leads to"} {
		if !strings.Contains(a.Text, want) {
			t.Errorf("text %q is missing %q", a.Text, want)
		}
	}
	// Reading order: the group (higher) first, then the left card before the right one.
	if strings.Index(a.Text, "Sprint") > strings.Index(a.Text, "First idea") || strings.Index(a.Text, "First idea") > strings.Index(a.Text, "Plan") {
		t.Errorf("text is not in reading order: %q", a.Text)
	}
	if strings.Join(a.Backlinks, ",") != "pg_other,pg_road" {
		t.Errorf("backlinks = %v", a.Backlinks)
	}
	if strings.Join(a.Assets, ",") != "assets/pic.png" {
		t.Errorf("assets = %v", a.Assets)
	}
	if a.BlockCount != 7 {
		t.Errorf("block count = %d, want one per card (7)", a.BlockCount)
	}
}

func TestCanvasMarkdown(t *testing.T) {
	md, err := RenderMarkdown(sampleCanvas, RenderOptions{ResolvePageTitle: func(string) string { return "Other" }})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"## Sprint", "# Plan", "- ship it", "![pic.png](assets/pic.png)", "[Example](https://example.com)"} {
		if !strings.Contains(md, want) {
			t.Errorf("markdown is missing %q:\n%s", want, md)
		}
	}
}

func TestEmptyCanvas(t *testing.T) {
	if !IsCanvasDocument(EmptyCanvas()) || IsCanvasDocument(EmptyDocument()) {
		t.Fatal("IsCanvasDocument misreads documents")
	}
	a, err := Analyze(EmptyCanvas())
	if err != nil || a.BlockCount != 0 || a.Text != "" {
		t.Fatalf("empty canvas analysis = %+v, %v", a, err)
	}
}
