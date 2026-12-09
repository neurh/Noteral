import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/newsreader";
import "@blocknote/mantine/style.css";
import "./styles.css";
import "./styles/database.css";
import "./styles/database-formula.css";
import "./styles/database-cells.css";
import "./styles/database-relations.css";
import "./styles/home.css";
import "./styles/home-custom.css";
import "./styles/extensions.css";
import "./styles/assistant.css";
import "./styles/assistantFiles.css";
import "./styles/browser.css";
import "./styles/editor-toolbars.css";
import "./styles/blocks.css";
import "./styles/rail.css";
import "./styles/chrome.css";
import "./styles/canvas.css";
import "./styles/canvas-content.css";
import "./styles/print.css";
import App from "./App";
import { customizations } from "./lib/customizations";
import { installFocusRing } from "./lib/focusRing";

const root = document.getElementById("root");
if (!root) throw new Error("Noteral root element is missing");
// Apply the saved appearance and layout (themes, layers, status bar and rail layouts) at
// startup rather than on the first SDK call that happens to read them.
void customizations.load();
installFocusRing();
createRoot(root).render(<App />);
