package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"noteral/internal/blocknote"
)

// TaskItem is one checklist block on a page.
type TaskItem struct {
	BlockID string `json:"blockId"`
	Text    string `json:"text"`
	Checked bool   `json:"checked"`
}

// PageTasks is a page with the checklist items written on it, in page order.
type PageTasks struct {
	Page  PageMeta   `json:"page"`
	Tasks []TaskItem `json:"tasks"`
	Open  int        `json:"open"`
	Done  int        `json:"done"`
}

const (
	taskPageCap = 500
	taskCap     = 5000
	taskTextCap = 400
)

// ErrTaskGone means the checklist item is no longer on the page.
var ErrTaskGone = errors.New("that task is no longer on the page")

// ListTasks returns every page that has checklist items, most recently edited
// first, with each item's text (page links written as their titles) and state.
func (s *Store) ListTasks(workspaceID string) ([]PageTasks, error) {
	out := []PageTasks{}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return out, err
	}
	titles, err := pageTitles(ws.DB)
	if err != nil {
		return out, err
	}
	// The LIKE keeps the walk to pages that can hold a checklist at all.
	rows, err := ws.DB.Query(`SELECT `+metaColumnsP+`, p.doc_json FROM pages p
		WHERE p.deleted_at IS NULL AND p.kind<>'folder' AND p.doc_json LIKE '%"checkListItem"%'
		ORDER BY p.updated_at DESC LIMIT ?`, taskPageCap)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	total := 0
	for rows.Next() && total < taskCap {
		var p PageMeta
		var doc string
		if err := rows.Scan(append(metaDest(&p), &doc)...); err != nil {
			return out, err
		}
		page := PageTasks{Page: p, Tasks: []TaskItem{}}
		eachTask(doc, titles, func(item TaskItem) {
			if total >= taskCap {
				return
			}
			total++
			page.Tasks = append(page.Tasks, item)
			if item.Checked {
				page.Done++
			} else {
				page.Open++
			}
		})
		if len(page.Tasks) > 0 {
			out = append(out, page)
		}
	}
	return out, rows.Err()
}

// SetTaskChecked ticks or unticks one checklist block and saves the page,
// so it gets the usual revision check, version snapshot and index update.
// A locked page is refused with ErrPageLocked.
func (s *Store) SetTaskChecked(workspaceID, pageID, blockID string, checked bool) (SaveResult, error) {
	doc, err := s.OpenPage(workspaceID, pageID)
	if err != nil {
		return SaveResult{}, err
	}
	if pageReadOnly(doc.Data) {
		return SaveResult{}, ErrPageLocked
	}
	next, changed, err := setChecked(doc.DocJSON, blockID, checked)
	if err != nil {
		return SaveResult{}, err
	}
	if !changed {
		return SaveResult{Revision: doc.Revision, UpdatedAt: doc.UpdatedAt}, nil
	}
	return s.SavePage(workspaceID, pageID, next, doc.Revision)
}

func pageTitles(db *sql.DB) (map[string]string, error) {
	titles := map[string]string{}
	rows, err := db.Query(`SELECT id,title FROM pages WHERE deleted_at IS NULL`)
	if err != nil {
		return titles, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, title string
		if err := rows.Scan(&id, &title); err != nil {
			return titles, err
		}
		titles[id] = title
	}
	return titles, rows.Err()
}

// eachTask calls fn for every checklist block, depth first, in page order.
func eachTask(docJSON string, titles map[string]string, fn func(TaskItem)) {
	blocks, err := blocknote.Parse(docJSON)
	if err != nil {
		return
	}
	var walk func(items []any, depth int)
	walk = func(items []any, depth int) {
		if depth > 80 {
			return
		}
		for _, item := range items {
			block, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if block["type"] == "checkListItem" {
				id, _ := block["id"].(string)
				var text blockText
				text.collect(block["content"], titles, false, 0)
				label := strings.TrimSpace(string(text.runes))
				if r := []rune(label); len(r) > taskTextCap {
					label = string(r[:taskTextCap]) + "…"
				}
				props, _ := block["props"].(map[string]any)
				checked, _ := props["checked"].(bool)
				if id != "" {
					fn(TaskItem{BlockID: id, Text: label, Checked: checked})
				}
			}
			if children, ok := block["children"].([]any); ok {
				walk(children, depth+1)
			}
		}
	}
	walk(blocks, 0)
}

// setChecked sets props.checked on the checklist block blockID. changed is
// false when it already had that state.
func setChecked(docJSON, blockID string, checked bool) (string, bool, error) {
	var blocks []any
	dec := json.NewDecoder(strings.NewReader(docJSON))
	dec.UseNumber() // keep numbers exactly as written
	if err := dec.Decode(&blocks); err != nil {
		return "", false, err
	}
	block := findBlock(blocks, blockID, 0)
	if block == nil || block["type"] != "checkListItem" {
		return "", false, ErrTaskGone
	}
	props, ok := block["props"].(map[string]any)
	if !ok {
		props = map[string]any{}
		block["props"] = props
	}
	if current, _ := props["checked"].(bool); current == checked {
		return docJSON, false, nil
	}
	props["checked"] = checked
	raw, err := json.Marshal(blocks)
	if err != nil {
		return "", false, err
	}
	return string(raw), true, nil
}
