import { app, Menu, type MenuItemConstructorOptions } from "electron"

import { APP_DISPLAY_NAME } from "./app-name"

/** Opening at login, as a checkbox: the runner then takes turns from the moment the computer starts. */
function openAtLoginItem(): MenuItemConstructorOptions {
  return {
    label: "Open at Login",
    type: "checkbox",
    checked: app.getLoginItemSettings().openAtLogin,
    click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
  }
}

/**
 * The menu bar: the app menu with Settings (⌘,) and Open at Login, the standard Edit, View and
 * Window menus, and Help. Reload and Developer Tools stay, so a stuck page can be recovered.
 */
export function setAppMenu(options: { openSettings: () => void; openRunners: () => void }): void {
  const mac = process.platform === "darwin"
  const name = APP_DISPLAY_NAME
  const loginItem = mac || process.platform === "win32" ? [openAtLoginItem()] : []

  const appMenu: MenuItemConstructorOptions = {
    label: name,
    submenu: [
      { role: "about", label: `About ${name}` },
      { type: "separator" },
      { label: "Settings…", accelerator: "CmdOrCtrl+,", click: options.openSettings },
      { label: "Computer settings…", click: options.openRunners },
      ...loginItem,
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide", label: `Hide ${name}` },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit", label: `Quit ${name}` },
    ],
  }

  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [appMenu] : []),
    ...(mac
      ? []
      : [
          {
            label: "File",
            submenu: [
              { label: "Settings…", accelerator: "CmdOrCtrl+,", click: options.openSettings },
              { label: "Computer settings…", click: options.openRunners },
              ...loginItem,
              { type: "separator" as const },
              // A bare quit role carries ⌘Q on macOS only, and the page prints this shortcut.
              { role: "quit" as const, accelerator: "CmdOrCtrl+Q" },
            ],
          },
        ]),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
