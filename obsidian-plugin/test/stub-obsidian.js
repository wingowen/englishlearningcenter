export class Plugin {
  constructor() {
    this.manifest = { id: 'elc-english', version: '0.1.0', dir: '/tmp/elc' }
    this.app = {}
  }
  async loadData() { return {} }
  async saveData() {}
  registerView() {}
  addRibbonIcon() {}
  addCommand() {}
  registerEvent() {}
  addSettingTab() {}
}
export class ItemView { constructor(leaf) { this.leaf = leaf } }
export class Modal { constructor(app) { this.app = app } }
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin } }
export class Notice { constructor(msg) { console.log('[notice]', msg) } }
export class Setting {
  setName() { return this }
  setDesc() { return this }
  addText() { return this }
  addToggle() { return this }
  addButton() { return this }
  setButtonText() { return this }
  onClick() { return this }
}

export async function requestUrl(opt) {
  return { status: 404, json: null, text: '' }
}

export const Platform = { isDesktopApp: true, isMobileApp: false, isMobile: false }
export function setIcon() {}

export const MarkdownRenderer = { async render(app, md, el) { if (el) el.textContent = String(md || "") } }
