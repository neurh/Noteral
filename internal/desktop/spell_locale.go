package desktop

import "strings"

// spellLanguages lists the spell-checking languages for the user's locale,
// most preferred first, as WebKitGTK wants them ("de_DE"): the LANGUAGE
// list, then LC_ALL, LC_MESSAGES and LANG. Encodings ("UTF-8") and
// modifiers ("@euro") are dropped, as are the C and POSIX locales. en_US
// always comes last, so English is checked when nothing else has a
// dictionary.
func spellLanguages(getenv func(string) string) []string {
	var candidates []string
	if list := getenv("LANGUAGE"); list != "" {
		candidates = append(candidates, strings.Split(list, ":")...)
	}
	for _, name := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if value := getenv(name); value != "" {
			candidates = append(candidates, value)
			if name == "LC_ALL" {
				// LC_ALL overrides the others.
				break
			}
		}
	}
	seen := map[string]bool{}
	var out []string
	add := func(lang string) {
		if lang != "" && !seen[lang] {
			seen[lang] = true
			out = append(out, lang)
		}
	}
	for _, candidate := range candidates {
		add(spellLanguage(candidate))
	}
	if seen["en_US"] {
		// Keep en_US last.
		filtered := out[:0]
		for _, lang := range out {
			if lang != "en_US" {
				filtered = append(filtered, lang)
			}
		}
		out = filtered
	}
	return append(out, "en_US")
}

// spellLanguage turns one locale name ("fr_FR.utf8@euro", "en-US") into a
// dictionary name ("fr_FR", "en_US"), or "" for C, POSIX and junk.
func spellLanguage(locale string) string {
	locale = strings.TrimSpace(locale)
	if i := strings.IndexAny(locale, ".@"); i >= 0 {
		locale = locale[:i]
	}
	locale = strings.ReplaceAll(locale, "-", "_")
	if locale == "" || locale == "C" || locale == "POSIX" {
		return ""
	}
	lang, region, hasRegion := strings.Cut(locale, "_")
	if !isLetters(lang) || len(lang) < 2 || len(lang) > 3 {
		return ""
	}
	lang = strings.ToLower(lang)
	if !hasRegion {
		return lang
	}
	if !isLetters(region) && !isDigits(region) || region == "" {
		return ""
	}
	return lang + "_" + strings.ToUpper(region)
}

func isLetters(s string) bool {
	for _, r := range s {
		if (r < 'a' || r > 'z') && (r < 'A' || r > 'Z') {
			return false
		}
	}
	return s != ""
}

func isDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return s != ""
}
