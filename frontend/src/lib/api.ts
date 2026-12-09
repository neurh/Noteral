import { AppService } from "../../bindings/noteral/internal/service";
import type { Bootstrap, DuplicateResult, ExportResult, RestoredBackupPage } from "../../bindings/noteral/internal/service/models";
import type { Asset } from "../../bindings/noteral/internal/assets/models";
import type { HomeCustomView, HomePrefs, HomeTabSettings } from "./home";
import type {
  CatalogEntry,
  CommunityPlugin,
  Details as PluginDetails,
  Info,
  Manifest,
  RegistryResult,
  Release,
  Runtime,
  Update as PluginUpdate,
} from "../../bindings/noteral/internal/plugins/models";
import type { PickedPlugin, PluginEnvironment, PluginSource } from "../../bindings/noteral/internal/service/models";
import type { ChatSummary, Model as AIModel, ProviderInput, ProviderView } from "../../bindings/noteral/internal/ai/models";
import type { BrowsePage, Page as WebPage, Request as WebRequest, Response as WebResponse, SearchResponse, SearchResult } from "../../bindings/noteral/internal/web/models";
import type {
  AppSettings,
  BackupInfo,
  BackupPage,
  BackupPageDocument,
  BackupPageRestore,
  BackupWorkspace,
  DeleteAssetsResult,
  DeletedWorkspace,
  ExternalBackup,
  MarkdownExport,
  MentionSnippet,
  PageDocument,
  PageMention,
  PageMentions,
  PageMeta,
  PageTasks,
  TagInfo,
  TagPage,
  TaskItem,
  PageVersion,
  PageVersionDocument,
  ReplacePreview,
  ReplaceResult,
  SaveResult,
  SearchHit,
  UnusedAsset,
  UnusedAssetsReport,
  Workspace,
  WorkspaceSnapshot,
} from "../../bindings/noteral/internal/store/models";

export type {
  AIModel,
  BrowsePage,
  ChatSummary,
  CommunityPlugin,
  PickedPlugin,
  PluginDetails,
  PluginEnvironment,
  PluginSource,
  PluginUpdate,
  ProviderInput,
  ProviderView,
  RegistryResult,
  Release,
  SearchResponse,
  SearchResult,
  WebPage,
  WebRequest,
  WebResponse,
};
export type { LibraryIndex, LibraryItem } from "../../bindings/noteral/internal/store/models";
export type { AppSettings, Asset, BackupInfo, DeleteAssetsResult, UnusedAsset, UnusedAssetsReport, BackupPage, BackupPageDocument, BackupPageRestore, RestoredBackupPage, BackupWorkspace, Bootstrap, DeletedWorkspace, CatalogEntry, ExternalBackup, DuplicateResult, ExportResult, Info, MarkdownExport, Manifest, MentionSnippet, PageDocument, PageMention, PageMentions, PageMeta, PageTasks, TagInfo, TagPage, TaskItem, PageVersion, PageVersionDocument, ReplacePreview, ReplaceResult, Runtime, SaveResult, SearchHit, Workspace, WorkspaceSnapshot };

export const api = {
  bootstrap: () => AppService.Bootstrap(),
  listWorkspaces: () => AppService.ListWorkspaces(),
  createWorkspace: (name: string) => AppService.CreateWorkspace(name),
  /** Creates the workspace in a new folder inside parent ("" = the app data folder). */
  createWorkspaceIn: (name: string, parent: string) => AppService.CreateWorkspaceIn(name, parent),
  /** The folder createWorkspaceIn would use, for showing before creating. */
  workspaceFolder: (parent: string, name: string) => AppService.WorkspaceFolder(parent, name),
  /** Folder picker for where a new workspace is kept; "" when cancelled. */
  chooseWorkspaceFolder: () => AppService.ChooseWorkspaceFolder(),
  renameWorkspace: (id: string, name: string) => AppService.RenameWorkspace(id, name),
  deleteWorkspace: (id: string) => AppService.DeleteWorkspace(id),
  listDeletedWorkspaces: () => AppService.ListDeletedWorkspaces(),
  restoreDeletedWorkspace: (entryId: string) => AppService.RestoreDeletedWorkspace(entryId),
  purgeDeletedWorkspace: (entryId: string) => AppService.PurgeDeletedWorkspace(entryId),
  openWorkspace: (id: string) => AppService.OpenWorkspace(id),
  openPage: (workspaceId: string, pageId: string) => AppService.OpenPage(workspaceId, pageId),
  createPage: (workspaceId: string, parentId: string) => AppService.CreatePage(workspaceId, parentId),
  createItem: (workspaceId: string, parentId: string, kind: string, title: string, data: string) =>
    AppService.CreateItem(workspaceId, parentId, kind, title, data),
  createItems: (workspaceId: string, parentId: string, kind: string, items: { title: string; data: string }[]) =>
    AppService.CreateItems(workspaceId, parentId, kind, items as never),
  setPageData: (workspaceId: string, pageId: string, data: string) => AppService.SetPageData(workspaceId, pageId, data),
  renamePage: (workspaceId: string, pageId: string, title: string) => AppService.RenamePage(workspaceId, pageId, title),
  setPageAppearance: (workspaceId: string, pageId: string, icon: string, cover: string) =>
    AppService.SetPageAppearance(workspaceId, pageId, icon, cover),
  trashPage: (workspaceId: string, pageId: string) => AppService.TrashPage(workspaceId, pageId),
  restorePage: (workspaceId: string, pageId: string) => AppService.RestorePage(workspaceId, pageId),
  deletePagePermanently: (workspaceId: string, pageId: string) => AppService.DeletePagePermanently(workspaceId, pageId),
  emptyTrash: (workspaceId: string) => AppService.EmptyTrash(workspaceId),
  /** Days a page stays in the trash before it is deleted for good; 0 is never. */
  getTrashRetention: () => AppService.GetTrashRetention(),
  setTrashRetention: (days: number) => AppService.SetTrashRetention(days),
  /** Lists attachments nothing mentions any more. Deletes nothing. */
  scanUnusedAssets: (workspaceId: string) => AppService.ScanUnusedAssets(workspaceId),
  /** Deletes the chosen attachments, each re-checked as unused first. */
  deleteUnusedAssets: (workspaceId: string, paths: string[]) => AppService.DeleteUnusedAssets(workspaceId, paths),
  duplicatePage: (workspaceId: string, pageId: string) => AppService.DuplicatePage(workspaceId, pageId),
  movePage: (workspaceId: string, pageId: string, newParentId: string, beforeId: string) =>
    AppService.MovePage(workspaceId, pageId, newParentId, beforeId),
  /** Puts a parent's children ("" = top level) in the given order; returns the whole tree. */
  reorderChildren: (workspaceId: string, parentId: string, orderedIds: string[]) => AppService.ReorderChildren(workspaceId, parentId, orderedIds),
  savePage: (workspaceId: string, pageId: string, docJson: string, expectedRevision: number) =>
    AppService.SavePage(workspaceId, pageId, docJson, expectedRevision),
  /** Settles an edit conflict. keepMine writes docJson over the page; otherwise it is kept only in page history. */
  resolveConflict: (workspaceId: string, pageId: string, docJson: string, seenRevision: number, keepMine: boolean) =>
    AppService.ResolveConflict(workspaceId, pageId, docJson, seenRevision, keepMine),
  listPageVersions: (workspaceId: string, pageId: string) => AppService.ListPageVersions(workspaceId, pageId),
  getPageVersion: (workspaceId: string, pageId: string, versionId: number) => AppService.GetPageVersion(workspaceId, pageId, versionId),
  restorePageVersion: (workspaceId: string, pageId: string, versionId: number) => AppService.RestorePageVersion(workspaceId, pageId, versionId),
  listBackups: () => AppService.ListBackups(),
  backupNow: () => AppService.BackupNow(),
  /** Folder picker for an off-machine backup; "" when cancelled. */
  chooseBackupFolder: () => AppService.ChooseBackupFolder(),
  saveBackupCopy: (parent: string) => AppService.SaveBackupCopy(parent),
  revealBackupCopy: (path: string) => AppService.RevealBackupCopy(path),
  chooseExportFolder: () => AppService.ChooseExportFolder(),
  exportWorkspaceMarkdown: (workspaceId: string, parent: string) => AppService.ExportWorkspaceMarkdown(workspaceId, parent),
  revealMarkdownExport: (path: string) => AppService.RevealMarkdownExport(path),
  restoreWorkspaceBackup: (backupId: string, workspaceId: string) => AppService.RestoreWorkspaceBackup(backupId, workspaceId),
  listBackupPages: async (backupId: string, workspaceId: string) => (await AppService.ListBackupPages(backupId, workspaceId)) ?? [],
  getBackupPage: (backupId: string, workspaceId: string, pageId: string) => AppService.GetBackupPage(backupId, workspaceId, pageId),
  /** Copies a page (and its sub-pages) out of a backup into a live workspace; live pages are never changed. */
  restoreBackupPage: (backupId: string, sourceWorkspaceId: string, pageId: string, targetWorkspaceId: string) =>
    AppService.RestoreBackupPage(backupId, sourceWorkspaceId, pageId, targetWorkspaceId),
  saveTabs: (workspaceId: string, tabs: string[], activeTab: string, homeTabs: Record<string, HomeTabSettings>, layout: string, homeViews: HomeCustomView[], homePrefs: HomePrefs) =>
    AppService.SaveUITabs(workspaceId, tabs, activeTab, homeTabs, layout, homeViews, homePrefs),
  toggleFavorite: (workspaceId: string, pageId: string) => AppService.ToggleFavorite(workspaceId, pageId),
  getFavorites: (workspaceId: string) => AppService.GetFavorites(workspaceId),
  getRecent: (workspaceId: string) => AppService.GetRecent(workspaceId),
  getBacklinks: (workspaceId: string, pageId: string) => AppService.GetBacklinks(workspaceId, pageId),
  getPageMentions: (workspaceId: string, pageId: string) => AppService.GetPageMentions(workspaceId, pageId),
  linkMention: (workspaceId: string, sourcePageId: string, blockId: string, targetPageId: string) =>
    AppService.LinkMention(workspaceId, sourcePageId, blockId, targetPageId),
  listTasks: (workspaceId: string) => AppService.ListTasks(workspaceId),
  listTrash: (workspaceId: string) => AppService.ListTrash(workspaceId),
  listLibrary: (workspaceId: string) => AppService.ListLibrary(workspaceId),
  /** The trashed pages inside trashed pages (a deleted folder's contents). */
  listTrashContents: (workspaceId: string) => AppService.ListTrashContents(workspaceId),
  listTags: (workspaceId: string) => AppService.ListTags(workspaceId),
  renameTag: (workspaceId: string, from: string, to: string) => AppService.RenameTag(workspaceId, from, to),
  previewReplace: (workspaceId: string, find: string, matchCase: boolean) => AppService.PreviewReplace(workspaceId, find, matchCase),
  replaceInPages: (workspaceId: string, find: string, replacement: string, matchCase: boolean, pageIds: string[]) =>
    AppService.ReplaceInPages(workspaceId, find, replacement, matchCase, pageIds),
  setTaskChecked: (workspaceId: string, pageId: string, blockId: string, checked: boolean) =>
    AppService.SetTaskChecked(workspaceId, pageId, blockId, checked),
  getLinkGraph: (workspaceId: string) => AppService.GetLinkGraph(workspaceId),
  search: (workspaceId: string, query: string, limit = 20) => AppService.Search(workspaceId, query, limit),
  getPageTitles: (workspaceId: string) => AppService.GetPageTitles(workspaceId),
  saveAsset: (workspaceId: string, pageId: string, filename: string, base64: string) =>
    AppService.SaveAsset(workspaceId, pageId, filename, base64),
  saveAssetFromUrl: (workspaceId: string, pageId: string, url: string) => AppService.SaveAssetFromURL(workspaceId, pageId, url),
  importAsset: (workspaceId: string, pageId: string, imagesOnly: boolean) =>
    AppService.ImportAsset(workspaceId, pageId, imagesOnly),
  exportJson: (workspaceId: string, pageId: string) => AppService.ExportPageJSON(workspaceId, pageId),
  exportMarkdown: (workspaceId: string, pageId: string) => AppService.ExportPageMarkdown(workspaceId, pageId),
  /** Saves the page as one HTML file; `bodyHtml` is the editor body (EditorHandle.getHTML). */
  exportHtml: (workspaceId: string, pageId: string, bodyHtml: string) => AppService.ExportPageHTML(workspaceId, pageId, bodyHtml),
  /** Asks where to save `content` and writes it; a cancelled dialog gives an empty path. */
  saveTextFile: (title: string, filename: string, filterName: string, pattern: string, content: string) =>
    AppService.SaveTextFile(title, filename, filterName, pattern, content),
  /** Like saveTextFile for bytes given as base64. */
  saveBinaryFile: (title: string, filename: string, filterName: string, pattern: string, base64: string) =>
    AppService.SaveBinaryFile(title, filename, filterName, pattern, base64),
  getSettings: () => AppService.GetSettings(),
  saveSettings: (settings: AppSettings) => AppService.SaveSettings(settings),
  getDataDir: () => AppService.GetDataDir(),
  revealDataDir: () => AppService.RevealDataDir(),
  /** Tells the window close hook the editors were flushed; saved is false when some edit could not be saved. */
  flushDone: (saved: boolean) => AppService.FlushDone(saved),
  /** Closes the window without waiting for unsaved edits (after the person confirms). */
  closeAnyway: () => AppService.CloseAnyway(),
  getUpdateStatus: () => AppService.GetUpdateStatus(),
  checkForUpdates: () => AppService.CheckForUpdates(),
  downloadUpdate: () => AppService.DownloadUpdate(),
  cancelUpdateDownload: () => AppService.CancelUpdateDownload(),
  restartToUpdate: () => AppService.RestartToUpdate(),
  skipUpdate: (version: string) => AppService.SkipUpdate(version),
  setAutoUpdateCheck: (on: boolean) => AppService.SetAutoUpdateCheck(on),
  listPlugins: () => AppService.ListPlugins(),
  togglePlugin: (id: string, enabled: boolean) => AppService.TogglePlugin(id, enabled),
  uninstallPlugin: (id: string) => AppService.UninstallPlugin(id),
  /** Changes an assistant-made or file-installed plugin's display name (id and version stay). */
  renamePlugin: (id: string, name: string) => AppService.RenamePlugin(id, name),
  /** Changes a made-in-Noteral plugin's name, categories, keywords, icon or colour in place (null/undefined fields stay). */
  updatePluginDetails: (id: string, details: PluginDetails) => AppService.UpdatePluginDetails(id, details),
  /** An icon, banner or screenshot from an installed plugin's bundle, as a data: URL. */
  pluginImage: (id: string, path: string) => AppService.PluginImage(id, path),
  /** An image of a community plugin, read from its latest release or repository, as a data: URL. */
  communityPluginImage: (repo: string, path: string) => AppService.CommunityPluginImage(repo, path),
  /** Zips an installed plugin and asks where to save it; resolves to the path, or "" when cancelled. */
  exportPluginBundle: (id: string) => AppService.ExportPluginBundle(id),
  getPluginEnvironment: () => AppService.GetPluginEnvironment(),
  pickPluginBundle: () => AppService.PickPluginBundle(),
  installPluginBundle: (token: string, approved: string[]) => AppService.InstallPluginBundle(token, approved),
  listPluginCatalog: () => AppService.ListPluginCatalog(),
  installCatalogPlugin: (id: string, approved: string[]) => AppService.InstallCatalogPlugin(id, approved),
  fetchCommunityRegistry: (url = "") => AppService.FetchCommunityRegistry(url),
  getCommunityRelease: (repo: string, expectedId: string) => AppService.GetCommunityRelease(repo, expectedId),
  getCommunityReadme: (repo: string) => AppService.GetCommunityReadme(repo),
  installCommunityPlugin: (repo: string, expectedId: string, approved: string[]) => AppService.InstallCommunityPlugin(repo, expectedId, approved),
  checkPluginUpdates: () => AppService.CheckPluginUpdates(),
  getPluginSource: (id: string) => AppService.GetPluginSource(id),
  installGeneratedPlugin: (manifest: Manifest, code: string, styles: string, approved: string[]) =>
    AppService.InstallGeneratedPlugin(manifest, code, styles, approved),
  pluginHTTP: (pluginId: string, request: WebRequest) => AppService.PluginHTTP(pluginId, request),
  getPluginRuntime: (id: string) => AppService.GetPluginRuntime(id),
  getPluginSettings: (id: string) => AppService.GetPluginSettings(id),
  savePluginSettings: (id: string, patch: Record<string, unknown>) => AppService.SavePluginSettings(id, patch),
  getPluginStorage: (id: string, scope: string, key: string) => AppService.GetPluginStorage(id, scope, key),
  setPluginStorage: (id: string, scope: string, key: string, value: string) => AppService.SetPluginStorage(id, scope, key, value),
  deletePluginStorage: (id: string, scope: string, key: string) => AppService.DeletePluginStorage(id, scope, key),
  listPluginStorage: (id: string, scope: string, prefix: string) => AppService.ListPluginStorage(id, scope, prefix).then((list) => list ?? []),
  clearPluginStorage: (id: string, scope: string, prefix: string) => AppService.ClearPluginStorage(id, scope, prefix),
  getPluginStorageUsage: (id: string) => AppService.GetPluginStorageUsage(id),
  readPluginFile: (id: string, path: string, encoding: "text" | "base64") => AppService.ReadPluginFile(id, path, encoding),

  // Assistant: providers, streaming proxy, chats.
  listAIProviders: () => AppService.ListAIProviders(),
  saveAIProvider: (input: ProviderInput) => AppService.SaveAIProvider(input),
  deleteAIProvider: (id: string) => AppService.DeleteAIProvider(id),
  listAIModels: (providerId: string) => AppService.ListAIModels(providerId),
  startAIStream: (requestId: string, providerId: string, model: string, body: string) =>
    AppService.StartAIStream(requestId, providerId, model, body),
  cancelAIStream: (requestId: string) => AppService.CancelAIStream(requestId),
  getAISettings: () => AppService.GetAISettings(),
  saveAISettings: (json: string) => AppService.SaveAISettings(json),
  listAIChats: () => AppService.ListAIChats(),
  getAIChat: (id: string) => AppService.GetAIChat(id),
  saveAIChat: (json: string) => AppService.SaveAIChat(json),
  deleteAIChat: (id: string) => AppService.DeleteAIChat(id),

  // Free web tools (no API key): DuckDuckGo/Wikipedia search and readable fetch.
  webSearch: (query: string, limit = 8) => AppService.WebSearch(query, limit),
  webFetch: (url: string, maxChars = 20000) => AppService.WebFetch(url, maxChars),
  webSearchImages: (query: string, orientation = "", limit = 8) => AppService.WebSearchImages(query, orientation, limit),

  // In-app browser: a readable copy of a page plus whether it may be framed,
  // and the per-workspace browser document (tabs, bookmarks, history, prefs).
  browserLoad: (url: string) => AppService.BrowserLoad(url),
  getBrowserState: (workspaceId: string) => AppService.GetBrowserState(workspaceId),
  saveBrowserState: (workspaceId: string, json: string) => AppService.SaveBrowserState(workspaceId, json),

  // Creator-mode customizations document (tokens, CSS snippets, layout).
  getCanvasTemplates: () => AppService.GetCanvasTemplates(),
  saveCanvasTemplates: (json: string) => AppService.SaveCanvasTemplates(json),
  getCustomizations: () => AppService.GetCustomizations(),
  saveCustomizations: (json: string) => AppService.SaveCustomizations(json),
};

export function list<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.replace(/^Error:\s*/, "");
  const text = String(error ?? "Something went wrong");
  return text.replace(/^Error:\s*/, "");
}
