package ai

// Secrets returns every provider's API key and header value, so commands the
// assistant runs on the system shell can be kept from seeing them.
func (m *Manager) Secrets() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	list, err := m.readProviders()
	if err != nil {
		return nil
	}
	var out []string
	for _, p := range list {
		if p.APIKey != "" {
			out = append(out, p.APIKey)
		}
		for _, v := range p.Headers {
			if len(v) >= 8 {
				out = append(out, v)
			}
		}
	}
	return out
}
