/**
 * Which page an editor shows. Custom blocks render inside BlockNote and only
 * get the editor, so the page view records the page here for them.
 */
const pages = new WeakMap<object, string>();

export function setEditorPage(editor: object, pageId: string) {
  pages.set(editor, pageId);
}

export function editorPageId(editor: object): string {
  return pages.get(editor) ?? "";
}
