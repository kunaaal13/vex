import { app, Menu, type MenuItemConstructorOptions } from "electron"

/**
 * The menu bar: the app menu with Settings (⌘,), the standard Edit, View and Window menus, and
 * Help. Reload and Developer Tools stay, so a stuck page can be recovered.
 */
export function setAppMenu(options: { openSettings: () => void; openRunners: () => void }): void {
  const mac = process.platform === "darwin"
  const name = app.getName()

  const appMenu: MenuItemConstructorOptions = {
    label: name,
    submenu: [
      { role: "about", label: `About ${name}` },
      { type: "separator" },
      { label: "Settings…", accelerator: "CmdOrCtrl+,", click: options.openSettings },
      { label: "Runner settings…", click: options.openRunners },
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
              { label: "Runner settings…", click: options.openRunners },
              { type: "separator" as const },
              { role: "quit" as const },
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
