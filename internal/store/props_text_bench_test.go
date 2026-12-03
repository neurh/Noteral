package store

import (
	"fmt"
	"path/filepath"
	"testing"

	"noteral/internal/datadir"
)

// BenchmarkSetPageDataViewTweak measures a view-only change (a column width)
// on a 5,000-row database, which should not re-index the rows.
func BenchmarkSetPageDataViewTweak(b *testing.B) {
	st, _ := openBenchStore(b)
	db, err := st.CreateItem("ws_default", "", KindDatabase, "Deals", propsTestSchema)
	if err != nil {
		b.Fatal(err)
	}
	for start := 0; start < 5000; start += MaxBatchItems {
		items := make([]NewItem, 0, MaxBatchItems)
		for i := start; i < start+MaxBatchItems; i++ {
			items = append(items, NewItem{Title: fmt.Sprintf("Deal %d", i), Data: fmt.Sprintf(`{"values":{"co":"Company %d","st":"s1","am":%d}}`, i, i)})
		}
		if _, err := st.CreateItems("ws_default", db.ID, KindPage, items); err != nil {
			b.Fatal(err)
		}
	}
	schema := propsTestSchema[:len(propsTestSchema)-1]
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		data := fmt.Sprintf(`%s,"views":[{"id":"v1","type":"table","widths":{"co":%d}}]}`, schema, 100+i%50)
		if _, err := st.SetPageData("ws_default", db.ID, data); err != nil {
			b.Fatal(err)
		}
	}
}

func openBenchStore(b *testing.B) (*Store, datadir.Info) {
	b.Helper()
	info, err := datadir.Resolve(filepath.Join(b.TempDir(), "Data"))
	if err != nil {
		b.Fatal(err)
	}
	st, err := Open(info)
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = st.Close() })
	st.waitStartupBackup()
	return st, info
}
