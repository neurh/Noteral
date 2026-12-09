package desktop

import (
	"reflect"
	"testing"
)

func TestSpellLanguages(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
		want []string
	}{
		{"nothing set", map[string]string{}, []string{"en_US"}},
		{"LANG", map[string]string{"LANG": "de_DE.UTF-8"}, []string{"de_DE", "en_US"}},
		{"LC_ALL wins over LANG", map[string]string{"LC_ALL": "fr_FR.utf8@euro", "LANG": "de_DE.UTF-8"}, []string{"fr_FR", "en_US"}},
		{"LC_ALL over LC_MESSAGES", map[string]string{"LC_ALL": "it_IT", "LC_MESSAGES": "es_ES.UTF-8"}, []string{"it_IT", "en_US"}},
		{"LC_MESSAGES then LANG", map[string]string{"LC_MESSAGES": "es_ES.UTF-8", "LANG": "de_DE.UTF-8"}, []string{"es_ES", "de_DE", "en_US"}},
		{"C locale", map[string]string{"LANG": "C"}, []string{"en_US"}},
		{"POSIX and C.UTF-8", map[string]string{"LC_ALL": "C.UTF-8", "LANG": "POSIX"}, []string{"en_US"}},
		{"LANGUAGE list first", map[string]string{"LANGUAGE": "pt_BR:pt", "LANG": "pt_BR.UTF-8"}, []string{"pt_BR", "pt", "en_US"}},
		{"en_US stays last", map[string]string{"LANGUAGE": "en_US:de_DE", "LANG": "en_US.UTF-8"}, []string{"de_DE", "en_US"}},
		{"hyphen and case", map[string]string{"LANG": "en-gb"}, []string{"en_GB", "en_US"}},
		{"junk dropped", map[string]string{"LANGUAGE": "::x:../etc", "LANG": "nl_NL.UTF-8"}, []string{"nl_NL", "en_US"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := spellLanguages(func(key string) string { return tt.env[key] })
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("spellLanguages(%v) = %v, want %v", tt.env, got, tt.want)
			}
		})
	}
}
